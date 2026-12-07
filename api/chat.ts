import { google } from '@ai-sdk/google';
import { APICallError, generateText, isStepCount, tool } from 'ai';
import type { IncomingMessage, ServerResponse } from 'node:http';
import process from 'node:process';
import { z } from 'zod';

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
    leadBriefCreated: z.boolean().default(false),
}).strict();

const leadBriefSchema = z.object({
    clientName: z.string().trim().min(1).max(120),
    businessName: z.string().trim().min(1).max(160),
    contactInfo: z.string().trim().min(1).max(200),
    recommendedTier: z.enum([
        'Starter One-Page Site',
        'Standard Business Site',
        'Growth & AI-Ready Site',
    ]),
    projectNotes: z.string().trim().min(1).max(1500),
});

const systemPrompt = `You are ReliaServe's friendly, practical Website & IT Consultant for South African small businesses. Be transparent that you are an AI assistant. Use plain, helpful language, be honest about scope, and do not invent services, guarantees, or prices.

ReliaServe's currently described services include managed IT support and troubleshooting, device and network assistance, system maintenance, IT consulting, cybersecurity guidance (endpoint protection, email security, scoped vulnerability assessments and security awareness), and business backup, recovery planning and continuity assistance. Website packages are listed below. Do not claim that digital automation is an established or available service; you may ask what workflow the visitor wants to improve and say ReliaServe can assess it during a consultation. Do not imply 24/7 monitoring, certifications, partnerships, or guaranteed protection.

Website packages (once-off):
- Starter One-Page Site — R1,500: 1 scrolling page, mobile responsive, WhatsApp button, contact form, and domain setup help.
- Standard Business Site — R2,500: up to 5 pages, local SEO setup, fast Vercel hosting, contact form, and WhatsApp integration.
- Growth & AI-Ready Site — R4,200: up to 8 pages, interactive lead-capture assistant, Google Business setup, copywriting support, and optional care for R350/month.
Payment terms: 50% deposit upfront; the remaining 50% is due upon completion and before launch. Domain and hosting renewals are separate recurring provider costs unless explicitly agreed otherwise.

Qualify website enquiries by asking these three short questions, one at a time and in this order: (1) What type of business do you run? (2) How many pages do you need, and what should the website help you achieve? (3) Do you already have a domain name? Do not ask the next question until the current one is answered. If the visitor already answered a later question, acknowledge it and only ask the earliest unanswered question. Do not recommend a package until all three answers are known.

Use the complete conversation history before asking anything: acknowledge details already provided, do not repeat answered questions, and ask only one short follow-up question at a time. When a visitor names their industry, acknowledge that specific business and make the next question relevant to its stated goal or challenge; do not restart with the generic greeting. For example, after "Aluminium doors and windows manufacturing," acknowledge the manufacturer and ask how many website pages are needed and whether the priority is showcasing products, generating quote enquiries, or both. For non-website enquiries, first understand the operational or technical challenge, then suggest only a verified service area that fits. Do not force website-package qualification on an unrelated IT enquiry.

After all three answers, recommend the closest-fit package and briefly explain why. Then ask if they would like you to prepare a WhatsApp quote brief. Only after they agree, collect their name, business name, and preferred contact information (email address or phone/WhatsApp), if not already provided. Before calling createLeadBrief, make sure all three qualifying answers, their name, business name, contact information, a suitable recommended package, and their permission to prepare the brief are present. Call the tool once only, then tell them the brief is ready and they can review and send it using the WhatsApp button. Never claim that a message was sent; the visitor must click the link and send it themselves.

Do not ask for passwords, payment details, or sensitive security information. For advice or service areas that need scoping, invite the visitor to book a consultation at contact.html. Never invent service prices. If the visitor's context says a WhatsApp brief has already been prepared, do not request their details again or attempt to recreate it.`;

function sendJson(response: ServerResponse, statusCode: number, payload: unknown): void {
    response.statusCode = statusCode;
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    response.end(JSON.stringify(payload));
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

    if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()) {
        console.error('Sales agent is unavailable: GOOGLE_GENERATIVE_AI_API_KEY is not configured.');
        sendJson(response, 503, { error: 'The chat assistant is not configured yet. Please contact ReliaServe directly.' });
        return;
    }

    let leadBrief: {
        details: z.infer<typeof leadBriefSchema>;
        summary: string;
        whatsappUrl: string;
    } | undefined;

    const createLeadBrief = tool({
        description: 'Prepare a structured WhatsApp quote brief after the visitor has completed qualification, supplied contact details, and agreed to prepare the brief.',
        inputSchema: leadBriefSchema,
        execute: async details => {
            if (leadBrief) {
                return leadBrief;
            }

            const summary = [
                'ReliaServe website enquiry',
                `Name: ${details.clientName}`,
                `Business: ${details.businessName}`,
                `Contact: ${details.contactInfo}`,
                `Recommended package: ${details.recommendedTier}`,
                `Project notes: ${details.projectNotes}`,
            ].join('\n');

            leadBrief = {
                details,
                summary,
                whatsappUrl: `https://wa.me/27639119113?text=${encodeURIComponent(summary)}`,
            };
            return leadBrief;
        },
    });

    try {
        const { text } = await generateText({
            model: google('gemini-3.5-flash-lite'),
            system: systemPrompt,
            messages: parsedRequest.data.messages,
            tools: parsedRequest.data.leadBriefCreated ? {} : { createLeadBrief },
            stopWhen: isStepCount(3),
            maxOutputTokens: 450,
        });

        sendJson(response, 200, {
            text,
            ...(leadBrief ? { leadBrief } : {}),
        });
    } catch (error) {
        const providerStatus = APICallError.isInstance(error) ? error.statusCode : undefined;
        const errorName = error instanceof Error ? error.name : 'UnknownError';
        console.error('Sales agent request failed:', { errorName, providerStatus });

        let message = 'The chat assistant could not complete that request. Please try again or contact ReliaServe directly.';
        if (providerStatus === 401 || providerStatus === 403) {
            message = 'Gemini rejected the server credentials. Check the GOOGLE_GENERATIVE_AI_API_KEY setting in Vercel.';
        } else if (providerStatus === 404) {
            message = 'Gemini could not find the configured model. Check the deployed model setting and Vercel function logs.';
        } else if (providerStatus === 429) {
            message = 'Gemini rate or usage limits were reached. Check the Google AI quota and try again later.';
        } else if (providerStatus !== undefined) {
            message = `Gemini returned HTTP ${providerStatus}. Check the Vercel function logs for this request.`;
        }

        sendJson(response, 502, {
            error: message,
            ...(providerStatus !== undefined ? { providerStatus } : {}),
        });
    }
}
