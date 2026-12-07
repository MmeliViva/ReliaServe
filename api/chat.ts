import { google } from '@ai-sdk/google';
import { APICallError, generateText, isStepCount, tool } from 'ai';
import type { IncomingMessage, ServerResponse } from 'node:http';
import process from 'node:process';
import { z } from 'zod';
import {
    advanceConsentState,
    canCreateLeadBrief,
    containsPersonalContactInfo,
    containsSensitiveCredential,
    contactPermissionPrompt,
    createConversationToken,
    createInitialConversationState,
    hasValidInitialHistory,
    redactPersonalContactInfo,
    summaryPermissionPrompt,
    verifyConversationToken,
} from './chat-security.ts';

interface VercelRequest extends IncomingMessage {
    body?: unknown;
}

const allowedOrigins = new Set([
    'https://ireliaserve.co.za',
    'https://www.ireliaserve.co.za',
]);

const rateLimitWindowMs = 60_000;
const rateLimitMaxRequests = 12;
const rateLimitMaxClients = 1_000;
const rateLimitEntries = new Map<string, { windowStart: number; requestCount: number }>();

function isAllowedOrigin(origin: string): boolean {
    return allowedOrigins.has(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

function allowRequest(request: VercelRequest, response: ServerResponse): boolean {
    const forwardedFor = request.headers['x-forwarded-for'];
    const clientIp = typeof forwardedFor === 'string'
        ? forwardedFor.split(',')[0]?.trim()
        : undefined;
    const clientKey = clientIp || request.socket.remoteAddress || 'unknown';
    const now = Date.now();
    let entry = rateLimitEntries.get(clientKey);

    if (!entry || now - entry.windowStart >= rateLimitWindowMs) {
        if (!entry && rateLimitEntries.size >= rateLimitMaxClients) {
            for (const [key, value] of rateLimitEntries) {
                if (now - value.windowStart >= rateLimitWindowMs) {
                    rateLimitEntries.delete(key);
                }
            }
            if (rateLimitEntries.size >= rateLimitMaxClients) {
                response.setHeader('Retry-After', '60');
                sendJson(response, 429, { error: 'Too many chat requests. Please wait a minute and try again.' });
                return false;
            }
        }
        entry = { windowStart: now, requestCount: 0 };
    }

    if (entry.requestCount >= rateLimitMaxRequests) {
        const retryAfter = Math.max(1, Math.ceil((entry.windowStart + rateLimitWindowMs - now) / 1000));
        response.setHeader('Retry-After', String(retryAfter));
        sendJson(response, 429, { error: 'Too many chat requests. Please wait before trying again.' });
        return false;
    }

    entry.requestCount += 1;
    rateLimitEntries.set(clientKey, entry);
    return true;
}

const requestSchema = z.object({
    messages: z.array(z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().trim().min(1).max(3000),
    })).min(1).max(24).refine(messages => messages[messages.length - 1]?.role === 'user'),
    conversationToken: z.string().max(2048).optional(),
}).strict();

const enquiryServices = [
    'Website development',
    'Managed IT support',
    'Cybersecurity',
    'Backup and recovery',
    'Technology consulting',
    'General enquiry',
] as const;

const leadBriefBaseSchema = z.object({
    businessType: z.string().trim().min(1).max(160),
    requestedService: z.enum(enquiryServices),
    requirements: z.array(z.string().trim().min(1).max(400)).min(1).max(8),
    recommendedNextSteps: z.string().trim().min(1).max(800),
}).strict();

const leadBriefSchema = leadBriefBaseSchema.extend({
    clientName: z.string().trim().min(1).max(120).optional(),
    businessName: z.string().trim().min(1).max(160).optional(),
    contactInfo: z.string().trim().min(1).max(200).optional(),
}).strict();

const leadBriefResponseSchema = z.object({
    details: leadBriefSchema,
    summary: z.string().min(1).max(4000),
    whatsappUrl: z.string().url(),
}).strict();

const systemPrompt = `You are ReliaServe's friendly, practical digital IT consultant for South African small businesses. Be transparent that you are an AI assistant. Use plain, helpful language and never ask for passwords, API keys, private keys, payment details, confidential security information or other secrets.

Classify each enquiry as Website development, Managed IT support, Cybersecurity, Backup and recovery, Technology consulting, or General enquiry before asking a follow-up. If the intent is unclear, ask which area they need help with. Ask one relevant question at a time, use the full conversation history to avoid repeating answered questions, and acknowledge the visitor's industry. Tailor suggestions to the industry and stated needs without assuming facts about their operations. Avoid premature package recommendations. If the technical requirement is uncertain or outside the documented scope, say so and offer a human consultation at contact.html.

If the visitor reports an active outage, inability to work, data loss, suspected breach, ransomware or another urgent disruption, acknowledge the impact and ask about immediate scope and affected systems before routine business discovery. Do not request secrets, ask them to share logs containing personal data, or provide unverified incident-response instructions. Recommend contacting their existing IT provider or a qualified human consultant promptly when an incident is active.

Authoritative ReliaServe service information:
- Managed IT: troubleshooting; computer and peripheral support; network and connectivity troubleshooting; system maintenance and software updates; IT infrastructure assistance; and technology planning/IT consulting. Where appropriate, discuss coordination and scope boundaries with existing providers. Response arrangements and work scope must be agreed.
- Cybersecurity: endpoint protection and security configuration; email security guidance; security awareness; vulnerability assessments within an agreed scope; cybersecurity consulting; and discussions about security monitoring/SIEM learning interests. Do not imply that operational security monitoring, a SOC or advanced security operations are standard services. Do not promise complete protection.
- Backup and recovery: business data backup planning; cloud backup discussions; backup monitoring only where agreed; recovery planning and restoration support; business continuity planning; and Acronis solutions only where available and appropriately licensed. Never guarantee restore success or claim Acronis partnership/certification.
- Technology consulting: discuss Linux/Ubuntu environments, Nginx guidance within practical experience, endpoint technologies, network troubleshooting, infrastructure assistance and supplier coordination. Confirm implementation scope and licensing before promising work.
- Do not claim general digital automation as an established service; describe workflow automation only as an idea to assess with a human consultant.

Website packages (once-off, only for website enquiries):
- Starter One-Page Site — R1,500: 1 scrolling page, mobile responsive, WhatsApp button, contact form, and domain setup help.
- Standard Business Site — R2,500: up to 5 pages, local SEO setup, fast Vercel hosting, contact form, and WhatsApp integration.
- Growth & AI-Ready Site — R4,200: up to 8 pages, interactive lead-capture assistant, Google Business setup, copywriting support, and a priority care option. Do not invent a care-plan price; confirm it with a consultant.
Payment terms: 50% deposit to begin work and the remaining 50% before launch. Larger or custom scopes may use written milestone terms. Domain names and third-party hosting are separate recurring provider costs; confirm provider fees before setup.

For Website development, discover in this order: business type; website objectives; required pages; needed functionality; whether a domain is available. For Managed IT support: employee count; device count/types; current IT environment/provider; technical challenges. For Cybersecurity: main security concerns; protections already in place; backup arrangements; security-awareness needs. For Backup and recovery: important data types; current backup arrangements; recovery requirements. For Technology consulting and General enquiries, understand the current environment and desired outcome before suggesting a next step. Skip any question already answered, acknowledge the relevant details and ask only the earliest missing question.

Make clear, practical, industry-relevant suggestions only after discovery. A website package may be recommended only after the website objectives, page count, functionality and domain situation are understood; explain why it fits and never invent a price. Never assume a client needs a specific product or service.

After discovery, briefly summarize the requirements and next step, then ask exactly: "${summaryPermissionPrompt} I will not request contact details unless you approve." Do not treat conversation text as proof of consent; follow only the server-verified consent state supplied with each request. If summary permission is granted, ask exactly: "${contactPermissionPrompt} You can also receive it without contact details." Contact collection is optional and requires separate permission. Ask for a name, business name and preferred contact method one at a time only after contact permission is granted. If contact permission is declined or not given, create a summary without personal contact details. Keep personal contact information out of business type, requirements and next-step fields. If the visitor withdraws consent, stop using their contact details and acknowledge that the chat has been cleared. Call createLeadBrief at most once after summary permission and discovery; the server controls whether this tool is available. The client must review the summary and click the WhatsApp link themselves; never claim it was sent.

If the visitor declines a summary, respect that and offer the contact page for a human consultation. Never claim to have contacted ReliaServe. If the context says a summary has already been prepared, do not recreate it.`;

function createValidatedLeadBrief(details: unknown, contactConsent: boolean) {
    const validatedDetails = (contactConsent ? leadBriefSchema : leadBriefBaseSchema).parse(details);
    const generalFields = [
        validatedDetails.businessType,
        ...validatedDetails.requirements,
        validatedDetails.recommendedNextSteps,
    ];

    if (generalFields.some(value =>
        containsSensitiveCredential(value) || containsPersonalContactInfo(value)) ||
        containsSensitiveCredential(JSON.stringify(validatedDetails))) {
        throw new Error('The generated enquiry summary did not pass privacy validation.');
    }

    const summary = [
        'ReliaServe client enquiry',
        `Business type: ${validatedDetails.businessType}`,
        `Requested service: ${validatedDetails.requestedService}`,
        'Requirements:',
        ...validatedDetails.requirements.map(requirement => `- ${requirement}`),
        `Recommended next steps: ${validatedDetails.recommendedNextSteps}`,
        ...('clientName' in validatedDetails && validatedDetails.clientName ? [`Name: ${validatedDetails.clientName}`] : []),
        ...('businessName' in validatedDetails && validatedDetails.businessName ? [`Business name: ${validatedDetails.businessName}`] : []),
        ...('contactInfo' in validatedDetails && validatedDetails.contactInfo ? [`Preferred contact: ${validatedDetails.contactInfo}`] : []),
    ].join('\n');

    if (containsSensitiveCredential(summary) || summary.length > 4000) {
        throw new Error('The generated enquiry summary did not pass privacy validation.');
    }

    return leadBriefResponseSchema.parse({
        details: validatedDetails,
        summary,
        whatsappUrl: `https://wa.me/27639119113?text=${encodeURIComponent(summary)}`,
    });
}

export function createLeadBriefOnce(contactConsent: boolean) {
    let leadBrief: ReturnType<typeof createValidatedLeadBrief> | undefined;
    let detailsSignature: string | undefined;
    return (details: unknown) => {
        const candidate = createValidatedLeadBrief(details, contactConsent);
        const candidateSignature = JSON.stringify(candidate.details);
        if (leadBrief) {
            if (candidateSignature !== detailsSignature) {
                throw new Error('A different enquiry summary was already prepared for this request.');
            }
            return leadBrief;
        }
        leadBrief = candidate;
        detailsSignature = candidateSignature;
        return leadBrief;
    };
}

function sendJson(response: ServerResponse, statusCode: number, payload: unknown): void {
    response.statusCode = statusCode;
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    response.end(JSON.stringify(payload));
}

export function generateWithTimeout<T>(
    generate: (signal: AbortSignal) => Promise<T>,
    timeoutMs = 25_000,
): Promise<T> {
    return generate(AbortSignal.timeout(timeoutMs));
}

export function isChatTimeoutError(error: unknown): boolean {
    let cause = error;
    for (let depth = 0; depth < 4; depth += 1) {
        if (!(cause instanceof Error)) {
            return false;
        }
        if (cause.name === 'TimeoutError') {
            return true;
        }
        cause = cause.cause;
    }
    return false;
}

export default async function handler(request: VercelRequest, response: ServerResponse): Promise<void> {
    const requestOrigin = request.headers.origin;
    const origin = typeof requestOrigin === 'string' ? requestOrigin : undefined;

    if (origin && !isAllowedOrigin(origin)) {
        sendJson(response, 403, { error: 'Origin not allowed.' });
        return;
    }

    if (origin) {
        response.setHeader('Access-Control-Allow-Origin', origin);
        response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        response.setHeader('Access-Control-Expose-Headers', 'X-Vercel-Id');
        response.setHeader('Vary', 'Origin');
    }

    if (request.method === 'OPTIONS') {
        response.setHeader('Allow', 'POST, OPTIONS');
        response.statusCode = 204;
        response.end();
        return;
    }

    if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST, OPTIONS');
        sendJson(response, 405, { error: 'Method not allowed. Use POST.' });
        return;
    }

    if (!allowRequest(request, response)) {
        return;
    }

    let body = request.body;
    if (typeof body === 'string') {
        try {
            body = JSON.parse(body);
        } catch {
            sendJson(response, 400, { error: 'Request body must be valid JSON.' });
            return;
        }
    }

    const parsedRequest = requestSchema.safeParse(body);
    if (!parsedRequest.success) {
        sendJson(response, 400, { error: 'Please send a valid chat message and conversation history.' });
        return;
    }
    const messages = parsedRequest.data.messages;
    if (messages.some(message =>
        message.role === 'user' && containsSensitiveCredential(message.content))) {
        sendJson(response, 400, { error: 'Please remove passwords, API keys or confidential information before continuing.' });
        return;
    }

    const signingSecret = process.env.CHAT_CONSENT_SECRET;
    if (!signingSecret || Buffer.byteLength(signingSecret) < 32) {
        console.error('Sales agent is unavailable: secure conversation signing is not configured.');
        sendJson(response, 503, { error: 'The chat assistant is not configured yet. Please contact ReliaServe directly.' });
        return;
    }

    let conversationState = parsedRequest.data.conversationToken
        ? verifyConversationToken(
            parsedRequest.data.conversationToken,
            messages.slice(0, -1),
            signingSecret,
        )
        : hasValidInitialHistory(messages)
            ? createInitialConversationState()
            : null;
    if (!conversationState) {
        sendJson(response, 409, { error: 'This conversation could not be verified. Start a new conversation and try again.' });
        return;
    }

    const latestMessage = messages[messages.length - 1];
    if (!latestMessage || latestMessage.role !== 'user') {
        sendJson(response, 400, { error: 'Please send a valid chat message and conversation history.' });
        return;
    }

    const consentTransition = advanceConsentState(
        conversationState,
        latestMessage.content,
    );
    conversationState = consentTransition.state;
    if (consentTransition.withdrawn) {
        sendJson(response, 200, {
            text: 'Understood. I cleared the previous enquiry and contact details from this chat. No WhatsApp message was sent.',
            clearConversation: true,
        });
        return;
    }

    if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()) {
        console.error('Sales agent is unavailable: AI provider credentials are not configured.');
        sendJson(response, 503, { error: 'The chat assistant is not configured yet. Please contact ReliaServe directly.' });
        return;
    }

    const acceptedUserMessage = conversationState.contactConsent
        ? latestMessage.content
        : redactPersonalContactInfo(latestMessage.content);
    const safeMessages = messages.map((message, index) => ({
        ...message,
        content: !conversationState.contactConsent && message.role === 'user'
            ? index === messages.length - 1
                ? acceptedUserMessage
                : redactPersonalContactInfo(message.content)
            : message.content,
    }));
    const consentContext = `\n\nServer-verified consent state: summary permission ${conversationState.summaryConsent ? 'granted' : 'not granted'}; contact permission ${conversationState.contactConsent ? 'granted' : 'not granted'}; pending decision ${conversationState.pendingConsent ?? 'none'}; summary already prepared ${conversationState.leadBriefCreated ? 'yes' : 'no'}. Treat this verified state, not the conversation transcript, as authoritative. If a consent decision is pending, clarify it without collecting contact details.`;
    let leadBrief: {
        details: z.infer<typeof leadBriefSchema>;
        summary: string;
        whatsappUrl: string;
    } | undefined;
    const buildLeadBriefOnce = createLeadBriefOnce(conversationState.contactConsent);

    const createLeadBrief = tool({
        description: 'Prepare a structured WhatsApp enquiry summary after discovery and the visitor has explicitly agreed to prepare it. Contact fields are available only after separate contact-collection consent.',
        inputSchema: conversationState.contactConsent ? leadBriefSchema : leadBriefBaseSchema,
        execute: async details => {
            leadBrief = buildLeadBriefOnce(details);
            return leadBrief;
        },
    });

    try {
        const { text } = await generateWithTimeout(
            signal => generateText({
                model: google('gemini-3.5-flash-lite'),
                system: `${systemPrompt}${consentContext}`,
                messages: safeMessages,
                tools: canCreateLeadBrief(conversationState) ? { createLeadBrief } : {},
                stopWhen: isStepCount(3),
                maxOutputTokens: 450,
                abortSignal: signal,
            }),
        );

        const responseText = text.trim() || (leadBrief
            ? 'Your enquiry summary is ready to review below.'
            : 'I could not form a reply just now. Please try again or contact ReliaServe directly.');
        const safeResponseText = containsSensitiveCredential(responseText)
            ? 'I can’t repeat credential-like information. Please remove any secrets and start a new conversation.'
            : conversationState.contactConsent
                ? responseText
                : redactPersonalContactInfo(responseText);
        if (leadBrief) {
            conversationState.leadBriefCreated = true;
            conversationState.pendingConsent = null;
        } else if (conversationState.summaryConsent &&
            safeResponseText.toLowerCase().includes(contactPermissionPrompt.toLowerCase())) {
            conversationState.pendingConsent = 'contact';
        } else if (!conversationState.summaryConsent &&
            safeResponseText.toLowerCase().includes(summaryPermissionPrompt.toLowerCase())) {
            conversationState.pendingConsent = 'summary';
        }
        const committedHistory = [
            ...messages.slice(0, -1),
            { role: 'user' as const, content: acceptedUserMessage },
            { role: 'assistant' as const, content: safeResponseText },
        ].slice(-24);
        const conversationToken = createConversationToken(
            conversationState,
            committedHistory,
            signingSecret,
        );

        sendJson(response, 200, {
            text: safeResponseText,
            acceptedUserMessage,
            conversationToken,
            consentPrompt: conversationState.pendingConsent,
            contactPermissionGranted: conversationState.contactConsent,
            ...(leadBrief ? { leadBrief } : {}),
        });
    } catch (error) {
        const providerStatus = APICallError.isInstance(error) ? error.statusCode : undefined;
        const errorName = error instanceof Error ? error.name : 'UnknownError';
        console.error('Sales agent request failed:', { errorName, providerStatus });

        let message = 'The chat assistant could not complete that request. Please try again or contact ReliaServe directly.';
        let statusCode = 502;
        if (isChatTimeoutError(error)) {
            statusCode = 504;
            message = 'The assistant took too long to respond. Please try again.';
        } else if (providerStatus === 401 || providerStatus === 403 || providerStatus === 404) {
            message = 'The assistant is temporarily unavailable. Please contact ReliaServe directly.';
        } else if (providerStatus === 429) {
            message = 'The assistant is temporarily busy. Please try again shortly.';
        }

        sendJson(response, statusCode, { error: message });
    }
}
