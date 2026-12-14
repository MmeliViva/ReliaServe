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
    isAllowedChatOrigin,
    redactPersonalContactInfo,
    summaryPermissionPrompt,
    verifyConversationToken,
} from './chat-security.ts';
import {
    analyzeConversation,
    classifyLeadReadiness,
    confirmationQuestionForField,
    createDeterministicIntelligenceReply,
    discoveryFlows,
    enquiryServices,
    formatIntelligenceContext,
    getPreliminaryWebsitePackage,
    isDiscoveryFieldRelevantToService,
    isUpdatedSummaryRequest,
    isAdviceRequest,
    isValidWebsitePackageRecommendation,
    recommendationLabelsFor,
    recordPresentedRecommendations,
    updateDiscoveryState,
    type ConversationMessage,
    type ConversationDiscoveryState,
    type DiscoveryField,
} from './chat-intelligence.ts';

interface VercelRequest extends IncomingMessage {
    body?: unknown;
}

const rateLimitWindowMs = 60_000;
const rateLimitMaxRequests = 12;
const rateLimitMaxClients = 1_000;
const rateLimitEntries = new Map<string, { windowStart: number; requestCount: number }>();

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

const leadReadinessCategories = [
    'Exploring options',
    'Requirements identified',
    'Ready for consultation',
    'Ready for quotation',
    'Urgent technical assistance',
] as const;

const websitePackageOptions = [
    'Starter One-Page Site — R1,500',
    'Standard Business Site — R2,500',
    'Growth & AI-Ready Site — R4,200',
] as const;

const leadBriefBaseSchema = z.object({
    businessType: z.string().trim().min(1).max(160).optional(),
    businessName: z.string().trim().min(1).max(160).optional(),
    requestedService: z.enum(enquiryServices),
    requirements: z.array(z.string().trim().min(1).max(400)).max(12).optional(),
    objectives: z.array(z.string().trim().min(1).max(300)).max(5).optional(),
    currentChallenges: z.array(z.string().trim().min(1).max(300)).max(5).optional(),
    targetTimeline: z.string().trim().min(1).max(200).optional(),
    recommendedPackage: z.enum(websitePackageOptions).optional(),
    recommendedPackageReason: z.string().trim().min(1).max(400).optional(),
    additionalServiceRequirements: z.array(z.string().trim().min(1).max(300)).max(5).optional(),
    additionalServiceRecommendations: z.array(z.string().trim().min(1).max(300)).max(5).optional(),
    recommendedFeatures: z.array(z.string().trim().min(1).max(300)).max(8).optional(),
    outstandingQuestions: z.array(z.string().trim().min(1).max(300)).max(8).optional(),
    assumptionsAndRecommendations: z.array(z.string().trim().min(1).max(300)).max(5).optional(),
    leadReadiness: z.enum(leadReadinessCategories),
    recommendedNextSteps: z.string().trim().min(1).max(800),
}).strict();

const leadBriefSchema = leadBriefBaseSchema.extend({
    clientName: z.string().trim().min(1).max(120).optional(),
    contactInfo: z.string().trim().min(1).max(200).optional(),
}).strict();

const leadBriefResponseSchema = z.object({
    details: leadBriefSchema,
    summary: z.string().min(1).max(4000),
    whatsappUrl: z.string().url(),
}).strict();

const systemPrompt = `You are ReliaServe's friendly, practical digital IT consultant for South African small businesses. Be transparent that you are an AI assistant. Use plain, helpful language and never ask for passwords, API keys, private keys, authentication codes, payment details, confidential security information or other secrets.

Classify each enquiry as Website development, Managed IT support, Cybersecurity, Backup and recovery, Technology consulting, or General enquiry before asking a follow-up. If the intent is unclear, ask which area they need help with. Ask one concise primary question at a time, use the conversation history to remember answers and avoid repeating questions, and acknowledge the visitor's industry when known. Do not combine domain registration, business email, maintenance and budget into one question; ask about these separately only when relevant. Adapt discovery to what is already known rather than running a fixed questionnaire. Answer direct questions first; do not force discovery before giving useful assistance. Allow a customer to request an early consultant handover, skip optional questions, and never require a complete questionnaire before helping. Treat a business name and budget as optional. Tailor suggestions to stated needs without assuming facts about the business. If the technical requirement is uncertain or outside the documented scope, say so and offer a human consultation through contact.html.

Recognize requests for advice such as "suggest", "advise me", "what do you recommend?", "I don't know", "what would be best for my business?", "you decide" or "help me choose". Treat these as requests for guidance, not confirmed requirements. Give a brief, relevant recommendation grounded in the known industry, objectives and stated needs, label it as a suggestion, then ask one useful follow-up question. Do not record the words asking for advice as project requirements. If an answer is ambiguous, including a possible typo such as "N0", clarify rather than assume. Interpret a clear "no" as the absence of the resource or requirement asked about, and normalize clear relative timelines such as "in a month" to approximately one month.

If the visitor reports an active outage, inability to work, data loss, suspected breach, ransomware or another urgent disruption, prioritize acknowledging the impact and clarifying immediate scope, business disruption and urgency before routine discovery. Identify it as "Urgent technical assistance" for consultant handover. Do not diagnose without sufficient evidence, request secrets, ask them to share logs containing personal data, or provide unverified incident-response instructions. Recommend contacting their existing IT provider or a qualified human consultant promptly when an incident is active.

Authoritative ReliaServe service information:
- Managed IT: troubleshooting; computer and peripheral support; network and connectivity troubleshooting; system maintenance and software updates; IT infrastructure assistance; and technology planning/IT consulting. Where appropriate, discuss coordination and scope boundaries with existing providers. Response arrangements and work scope must be agreed.
- Cybersecurity: endpoint protection and security configuration; email security guidance; security awareness and safer working practices; vulnerability assessments within an agreed scope; cybersecurity consulting; and discussions about security monitoring/SIEM learning interests. Do not imply that operational security monitoring, a SOC or advanced security operations are standard services. Do not promise complete protection.
- Backup and recovery: business data backup planning; cloud backup discussions; backup monitoring only where agreed; recovery planning and restoration support; business continuity planning; and Acronis solutions only where available and appropriately licensed. A consultant must assess detailed recovery requirements and solutions. Never guarantee restore success or claim Acronis partnership/certification.
- Technology consulting: discuss Linux/Ubuntu environments, Nginx guidance within practical experience, endpoint technologies, network troubleshooting, infrastructure assistance and supplier coordination. Confirm implementation scope and licensing before promising work. Workflow automation can only be raised as an opportunity for consultant assessment; do not promise automation capabilities or savings.
- Do not claim general digital automation as an established service; describe workflow automation only as an idea to assess with a human consultant.

Website packages (once-off, only for website enquiries):
- Starter One-Page Site — R1,500: 1 scrolling page, mobile responsive, WhatsApp button, contact form, and domain setup help.
- Standard Business Site — R2,500: up to 5 pages, local SEO setup, fast Vercel hosting, contact form, and WhatsApp integration.
- Growth & AI-Ready Site — R4,200: up to 8 pages, interactive lead-capture assistant, Google Business setup, copywriting support, and a priority care option. Do not invent a care-plan price; confirm it with a consultant.
Payment terms: 50% deposit to begin work and the remaining 50% before launch. Larger or custom scopes may use written milestone terms. Domain names and third-party hosting are separate recurring provider costs; confirm provider fees before setup.
The published web-services page mentions domain setup help and a priority care option, but does not publish business-email services or a care-plan price. Ask about domain, business email and maintenance needs when relevant; do not promise email provision, maintenance coverage or invent prices. Refer non-published scope to a consultant.

Adapt discovery to the service and known answers; use one concise question at a time and skip anything already answered. Website development: establish industry and any voluntarily offered business name, objectives, existing website availability, pages and features, target launch, logo/branding, product photographs and written content, domain needs, business email needs, maintenance interest, and optional budget. Ask about these as distinct questions only when useful; do not bundle domain, email, maintenance and budget. Prioritize the most useful unknowns and allow a consultant handover before all details are collected.

Make website suggestions industry-aware rather than assuming every business is alike. For example, an aluminium windows and doors manufacturer may benefit from a product catalogue with categories, previous installation galleries, quotation request forms, WhatsApp integration, service-area information and mobile-friendly design. For other industries, infer no specifics: use their stated product/service and objective to suggest appropriate options, then confirm what fits. When someone mentions selling online, clarify whether they need a product catalogue with quote requests, direct online purchasing/e-commerce, online bookings, or lead generation. Do not automatically treat e-commerce as a standard informational website or quote an unpublished e-commerce price; explain that e-commerce scope needs consultant assessment.

Recommend one of the published website packages only when the page count, core functionality and objective support the fit. Explain briefly why it fits the confirmed scope. If details are insufficient, give a clearly conditional recommendation and name what needs confirmation. Do not recommend a standard package for direct online purchasing/e-commerce without consultant scoping. Never invent package features or prices.
Managed IT support: establish business size, approximate computer count, operating systems, existing infrastructure and IT support arrangements, performance or network/connectivity challenges, preferred remote/on-site support, and business disruption/urgency. Do not diagnose without evidence or promise response times.
Cybersecurity: establish concerns and whether an incident is active first; then, where relevant, endpoint and email protection, staff awareness, update practices, access management, existing policies and backup arrangements. Urgent incidents take priority. Keep guidance defensive, educational and within published capabilities.
Backup and recovery: establish critical data, existing backup arrangements and whether storage is cloud/local, backup frequency, previous data loss, recovery requirements and continuity concerns. Explain that detailed recovery requirements and solutions require consultant assessment.
Technology consulting: understand business objectives, operational challenges, repetitive manual processes, current software, technology requirements, potential workflow automation opportunities, integrations and integration requirements, and relevant budget/timeline. Do not promise savings, outcomes or unsupported capabilities. For General enquiries, clarify the desired outcome without forcing a service choice.
If an answer is unknown or declined, accept that and move on. Keep relevant unanswered questions for the handover rather than asking every question. Offer additional services only when a stated need justifies it: website domain setup help; managed IT cybersecurity or backup planning where a concern is stated; cybersecurity awareness or backup planning where relevant; backup continuity planning; or consultant assessment of a stated process-improvement need. Label these as recommendations requiring confirmation. Never invent additional-service prices or make aggressive upsell suggestions.

Classify lead readiness for consultant handover, using only what the visitor voluntarily shared: Exploring options when the need is early/unclear; Requirements identified when meaningful needs are known; Ready for consultation when they request expert discussion or scoping; Ready for quotation only when enough scope is identified and they request a quote; Urgent technical assistance for active disruption/incidents. Do not infer this from personal characteristics, expose it as pressure, or use it to rush a purchase.

After offering assistance and collecting enough relevant information (not necessarily every discovery item), briefly explain the next step and ask exactly: "${summaryPermissionPrompt} I will not request contact details unless you approve." Do not treat conversation text as proof of consent; follow only the server-verified consent state supplied with each request. If summary permission is granted, ask exactly: "${contactPermissionPrompt} You can also receive it without contact details." Contact collection is optional and requires separate permission. Ask for a name or preferred contact method only after contact permission is granted; business name should be included only if voluntarily supplied. If a visitor skips a contact question, continue without that field and do not ask for a replacement. If contact permission is declined or not given, create a summary without personal contact details. Keep personal contact information out of business type, requirements, objectives, challenges and next-step fields. In the handover, use requirements and additionalServiceRequirements only for customer-confirmed needs; put proposed website features in recommendedFeatures and additional service suggestions in additionalServiceRecommendations or assumptionsAndRecommendations, clearly labelled as unconfirmed. Do not copy advice requests or meaningless short replies into requirements or repeat the same fact across summary sections. Distinguish confirmed information from recommendations, omit unknowns or list them as outstanding questions, and include relevant timeline, package fit and published price, readiness and recommended next action. Include a short package-fit rationale whenever recommending a package, and do not recommend a standard package for confirmed direct online purchasing. Use only a package/price pair listed above. If the visitor withdraws consent, stop using their contact details and acknowledge that the chat has been cleared. Call createLeadBrief at most once after summary permission; the server controls whether this tool is available. The client must review the summary and click the WhatsApp link themselves; never claim it was sent.

If the visitor declines a summary, respect that and offer the contact page for a human consultation. Never claim to have contacted ReliaServe. If the context says a summary has already been prepared, do not recreate it.`;

function createValidatedLeadBrief(
    details: unknown,
    contactConsent: boolean,
    messages: ConversationMessage[] = [],
    discoveryState?: ConversationDiscoveryState,
) {
    let validatedDetails = (contactConsent ? leadBriefSchema : leadBriefBaseSchema).parse(details);
    const service = discoveryState?.requestedService ?? validatedDetails.requestedService;
    const intelligence = analyzeConversation(
        messages,
        discoveryFlows[service],
        discoveryState,
    );
    if (messages.length > 0) {
        validatedDetails.requestedService = intelligence.requestedService ?? service;
        if (validatedDetails.requestedService !== 'Website development') {
            delete validatedDetails.recommendedPackage;
            delete validatedDetails.recommendedPackageReason;
            delete validatedDetails.recommendedFeatures;
        }
        if (intelligence.facts.industry) {
            validatedDetails.businessType = intelligence.facts.industry;
        } else {
            delete validatedDetails.businessType;
        }
        if (intelligence.facts.businessName) {
            validatedDetails.businessName = intelligence.facts.businessName;
        } else {
            delete validatedDetails.businessName;
        }
        if (intelligence.facts.objective) {
            validatedDetails.objectives = [intelligence.facts.objective];
        } else {
            delete validatedDetails.objectives;
        }
        if (intelligence.facts.timeline) {
            validatedDetails.targetTimeline = intelligence.facts.timeline;
        } else {
            delete validatedDetails.targetTimeline;
        }
        const factRequirements: Record<string, string> = {
            websiteStatus: `Existing website: ${intelligence.facts.websiteStatus ?? ''}`,
            salesModel: `Online sales model: ${intelligence.facts.salesModel ?? ''}`,
            features: `Confirmed website features: ${intelligence.facts.features ?? ''}`,
            assets: `Brand and content readiness: ${intelligence.facts.assets ?? ''}`,
            domain: `Domain requirement: ${intelligence.facts.domain ?? ''}`,
            domainSetup: `Domain setup assistance: ${intelligence.facts.domainSetup ?? ''}`,
            businessEmail: `Business email requirement: ${intelligence.facts.businessEmail ?? ''}`,
            maintenance: `Website maintenance requirement: ${intelligence.facts.maintenance ?? ''}`,
            businessSize: `Business size and computer count: ${intelligence.facts.businessSize ?? ''}`,
            infrastructure: `Operating systems, infrastructure and current support: ${intelligence.facts.infrastructure ?? ''}`,
            challenge: `Current challenge: ${intelligence.facts.challenge ?? ''}`,
            supportPreference: `Support preference and disruption: ${intelligence.facts.supportPreference ?? ''}`,
            businessApplications: `Business applications: ${intelligence.facts.businessApplications ?? ''}`,
            problemDuration: `Problem duration: ${intelligence.facts.problemDuration ?? ''}`,
            businessImpact: `Business impact: ${intelligence.facts.businessImpact ?? ''}`,
            existingITSupport: `Existing IT support arrangements: ${intelligence.facts.existingITSupport ?? ''}`,
            securityConcern: `Security concern and incident status: ${intelligence.facts.securityConcern ?? ''}`,
            protections: `Endpoint and email protections: ${intelligence.facts.protections ?? ''}`,
            securityPractices: `Updates, access, policies and staff awareness: ${intelligence.facts.securityPractices ?? ''}`,
            backup: `Current backup arrangements: ${intelligence.facts.backup ?? ''}`,
            criticalData: `Critical business data: ${intelligence.facts.criticalData ?? ''}`,
            previousDataLoss: `Previous data loss: ${intelligence.facts.previousDataLoss ?? ''}`,
            recoveryRequirements: `Recovery and continuity requirements: ${intelligence.facts.recoveryRequirements ?? ''}`,
            technologyRequirements: `Software and technology requirements: ${intelligence.facts.technologyRequirements ?? ''}`,
            processImprovement: `Process improvement opportunity: ${intelligence.facts.processImprovement ?? ''}`,
            integration: `Integration requirements: ${intelligence.facts.integration ?? ''}`,
        };
        const rememberedRequirements = Object.entries(factRequirements)
            .flatMap(([field, label]) => {
                if (!isDiscoveryFieldRelevantToService(
                    field as DiscoveryField,
                    validatedDetails.requestedService,
                )) {
                    return [];
                }
                const value = intelligence.facts[field as keyof typeof intelligence.facts];
                return value ? [`${label.split(':')[0]}: ${value}`] : [];
            });
        rememberedRequirements.push(
            ...(validatedDetails.requestedService === 'Website development'
                ? recommendationLabelsFor(discoveryState?.acceptedRecommendationIds ?? [])
                    .map(label => `Customer-confirmed feature: ${label}`)
                : []),
        );
        const adviceRequests = messages
            .filter(message => message.role === 'user' && isAdviceRequest(message.content))
            .map(message => message.content.toLowerCase());
        const confirmedRequirements = [
            ...(validatedDetails.requirements ?? []),
            ...rememberedRequirements,
        ].filter(requirement =>
            !/^\s*(?:yes|yeah|yep|no|nope|n0|suggest|advice|advise)[.!?]*\s*$/i.test(requirement) &&
            !/\b(?:online )?sales model\b.{0,40}\b(?:yes|yeah|yep|no|nope|n0)\b/i.test(requirement) &&
            !adviceRequests.some(request => requirement.toLowerCase().includes(request)))
            .filter((requirement, index, all) =>
                all.findIndex(candidate => candidate.toLowerCase() === requirement.toLowerCase()) === index);
        if (confirmedRequirements.length > 0) {
            validatedDetails.requirements = confirmedRequirements;
        } else {
            delete validatedDetails.requirements;
        }
        validatedDetails.leadReadiness = classifyLeadReadiness(messages, intelligence);
        validatedDetails.recommendedNextSteps = validatedDetails.requestedService === 'Website development'
            ? 'Confirm the final page, feature and domain scope, then provide a written quotation and implementation timeline.'
            : validatedDetails.requestedService === 'Managed IT support'
                ? 'Confirm affected devices, support preference, backup needs and urgency, then agree a scoped response and support arrangement.'
                : validatedDetails.requestedService === 'Cybersecurity'
                    ? 'Confirm incident status, endpoint and email protections, access practices and backup readiness, then arrange an agreed defensive assessment.'
                    : validatedDetails.requestedService === 'Backup and recovery'
                        ? 'Confirm the critical data, backup storage and frequency, and acceptable recovery time, then assess an appropriately scoped backup and restoration plan.'
                        : validatedDetails.requestedService === 'Technology consulting'
                            ? 'Map the current process and systems, confirm integration and licensing requirements, then assess a scoped improvement with a consultant.'
                            : 'Confirm the desired business outcome and available scope with a consultant before recommending a solution.';
        const acceptedIds = new Set(discoveryState?.acceptedRecommendationIds ?? []);
        const recommendedIds = discoveryState?.recommendedRecommendationIds ?? [];
        const unacceptedRecommendations = recommendationLabelsFor(
            recommendedIds.filter(id => !acceptedIds.has(id)),
        );
        if (unacceptedRecommendations.length > 0) {
            validatedDetails.recommendedFeatures = [
                ...new Set([
                    ...(validatedDetails.recommendedFeatures ?? []),
                    ...unacceptedRecommendations,
                ]),
            ].slice(0, 8);
        } else if (discoveryState?.acceptedRecommendationIds.length) {
            delete validatedDetails.recommendedFeatures;
        }

        const scope = [
            ...(validatedDetails.objectives ?? []),
            ...(validatedDetails.requirements ?? []),
            ...Object.values(intelligence.facts),
        ].join(' ');
        const directEcommerce = /\b(?:direct online (?:purchas(?:e|ing)|orders?)|e[- ]?commerce|online checkout)\b/i.test(scope) &&
            !/\b(?:no|not|without|don't need|do not need|not looking for)\b.{0,40}\b(?:direct online (?:purchas(?:e|ing)|orders?)|e[- ]?commerce|online checkout)\b/i.test(scope);
        if (directEcommerce) {
            delete validatedDetails.recommendedPackage;
            delete validatedDetails.recommendedPackageReason;
            validatedDetails.assumptionsAndRecommendations = [
                ...(validatedDetails.assumptionsAndRecommendations ?? []),
                'Direct online purchasing needs consultant scoping; no e-commerce package price or functionality is assumed.',
            ].slice(-5);
            validatedDetails.outstandingQuestions = [
                ...(validatedDetails.outstandingQuestions ?? []),
                'Confirm direct online purchasing scope and pricing with a consultant.',
            ].slice(-8);
        } else if (!validatedDetails.recommendedPackage) {
            const preliminaryPackage = getPreliminaryWebsitePackage(intelligence);
            if (preliminaryPackage) {
                validatedDetails.recommendedPackage = preliminaryPackage.packageName;
                validatedDetails.recommendedPackageReason = preliminaryPackage.reason;
                validatedDetails.outstandingQuestions = [
                    ...(validatedDetails.outstandingQuestions ?? []),
                    ...preliminaryPackage.outstandingQuestions,
                ].slice(-8);
            }
        }
        if (discoveryState?.omittedFields.length) {
            validatedDetails.outstandingQuestions = [
                ...(validatedDetails.outstandingQuestions ?? []),
                ...discoveryState.omittedFields.map(confirmationQuestionForField),
            ].slice(0, 8);
        }
        if (validatedDetails.recommendedPackage &&
            (!intelligence.facts.objective ||
                !(intelligence.facts.features || intelligence.facts.salesModel))) {
            delete validatedDetails.recommendedPackage;
            delete validatedDetails.recommendedPackageReason;
            validatedDetails.assumptionsAndRecommendations = [
                ...(validatedDetails.assumptionsAndRecommendations ?? []),
                'A website package is conditional on confirming the objective and core functionality with a consultant.',
            ].slice(-5);
            validatedDetails.outstandingQuestions = [
                ...(validatedDetails.outstandingQuestions ?? []),
                'Confirm the website objective and required functionality.',
            ].slice(-8);
        }
        validatedDetails.requirements = validatedDetails.requirements
            ? [...new Set(validatedDetails.requirements)].slice(0, 12)
            : undefined;
        validatedDetails.recommendedFeatures = validatedDetails.recommendedFeatures
            ? [...new Set(validatedDetails.recommendedFeatures)].slice(0, 5)
            : undefined;
        validatedDetails.additionalServiceRecommendations = validatedDetails.additionalServiceRecommendations
            ? [...new Set(validatedDetails.additionalServiceRecommendations)].slice(0, 5)
            : undefined;
        validatedDetails.outstandingQuestions = validatedDetails.outstandingQuestions
            ? [...new Set(validatedDetails.outstandingQuestions)].slice(0, 8)
            : undefined;
        validatedDetails.assumptionsAndRecommendations = validatedDetails.assumptionsAndRecommendations
            ? [...new Set(validatedDetails.assumptionsAndRecommendations)].slice(0, 5)
            : undefined;
    }
    if (Boolean(validatedDetails.recommendedPackage) !== Boolean(validatedDetails.recommendedPackageReason)) {
        throw new Error('A website package recommendation must include its fit rationale.');
    }
    if (validatedDetails.recommendedPackage &&
        validatedDetails.requestedService !== 'Website development') {
        throw new Error('Website packages may only be included for website enquiries.');
    }
    if (validatedDetails.recommendedFeatures?.length &&
        validatedDetails.requestedService !== 'Website development') {
        throw new Error('Website features may only be recommended for website enquiries.');
    }
    const websiteScope = [
        ...(validatedDetails.objectives ?? []),
        ...(validatedDetails.requirements ?? []),
    ].join(' ');
    const directEcommercePattern = /\b(?:direct online (?:purchas(?:e|ing)|orders?)|e[- ]?commerce|online checkout)\b/i;
    const ecommerceNegationPattern = /\b(?:no|not|without|don't need|do not need|not looking for)\b.{0,40}\b(?:direct online (?:purchas(?:e|ing)|orders?)|e[- ]?commerce|online checkout)\b|\b(?:direct online (?:purchas(?:e|ing)|orders?)|e[- ]?commerce|online checkout)\b.{0,40}\b(?:not required|not needed|not wanted)\b/i;
    if (validatedDetails.recommendedPackage &&
        directEcommercePattern.test(websiteScope) && !ecommerceNegationPattern.test(websiteScope)) {
        throw new Error('Direct online purchasing requires consultant scoping before a website package can be recommended.');
    }
    if (validatedDetails.recommendedPackage &&
        !isValidWebsitePackageRecommendation(
            validatedDetails.recommendedPackage,
            (validatedDetails.objectives ?? []).join(' '),
            validatedDetails.requirements ?? [],
        )) {
        throw new Error('The website package recommendation does not match a published package or confirmed scope.');
    }

    const generalFields = Object.entries(validatedDetails)
        .filter(([field]) => field !== 'clientName' && field !== 'contactInfo')
        .flatMap(([, value]) =>
            typeof value === 'string' ? [value] : Array.isArray(value) ? value : []);

    if (generalFields.some(value =>
        containsSensitiveCredential(value) || containsPersonalContactInfo(value)) ||
        containsSensitiveCredential(JSON.stringify(validatedDetails))) {
        throw new Error('The generated enquiry summary did not pass privacy validation.');
    }

    const summary = [
        'ReliaServe client enquiry',
        `Lead readiness (consultant): ${validatedDetails.leadReadiness}`,
        'Confirmed customer information:',
        ...(validatedDetails.businessType ? [`- Industry/business type: ${validatedDetails.businessType}`] : []),
        ...(validatedDetails.businessName ? [`- Business name: ${validatedDetails.businessName}`] : []),
        `- Requested service: ${validatedDetails.requestedService}`,
        ...(validatedDetails.objectives?.length
            ? ['Customer-stated objectives:', ...validatedDetails.objectives.map(objective => `- ${objective}`)]
            : []),
        ...(validatedDetails.currentChallenges?.length
            ? ['Customer-stated challenges:', ...validatedDetails.currentChallenges.map(challenge => `- ${challenge}`)]
            : []),
        ...(validatedDetails.requirements?.length
            ? ['Confirmed requirements:', ...validatedDetails.requirements.map(requirement => `- ${requirement}`)]
            : []),
        ...(validatedDetails.targetTimeline ? [`Target timeline: ${validatedDetails.targetTimeline}`] : []),
        ...(validatedDetails.recommendedPackage
            ? [`Recommended website package and published price: ${validatedDetails.recommendedPackage}`]
            : []),
        ...(validatedDetails.recommendedPackage
            ? ['Payment terms: 50% deposit to begin work; remaining balance before launch.']
            : []),
        ...(validatedDetails.recommendedPackageReason
            ? [`Package fit: ${validatedDetails.recommendedPackageReason}`]
            : []),
        ...(validatedDetails.additionalServiceRequirements?.length
            ? [
                'Customer-stated additional service requirements:',
                ...validatedDetails.additionalServiceRequirements.map(requirement => `- ${requirement}`),
            ]
            : []),
        ...(validatedDetails.recommendedFeatures?.length
            ? [
                'Recommended website features (not confirmed requirements):',
                ...validatedDetails.recommendedFeatures.map(feature => `- ${feature}`),
            ]
            : []),
        ...(validatedDetails.additionalServiceRecommendations?.length
            ? [
                'Additional service recommendations (not confirmed requirements):',
                ...validatedDetails.additionalServiceRecommendations.map(recommendation => `- ${recommendation}`),
            ]
            : []),
        ...(validatedDetails.outstandingQuestions?.length
            ? ['Outstanding questions (confirm with customer):', ...validatedDetails.outstandingQuestions.map(question => `- ${question}`)]
            : []),
        ...(validatedDetails.assumptionsAndRecommendations?.length
            ? [
                'Assumptions/recommendations (not customer-confirmed):',
                ...validatedDetails.assumptionsAndRecommendations.map(recommendation => `- ${recommendation}`),
            ]
            : []),
        `Consultant next steps: ${validatedDetails.recommendedNextSteps}`,
        ...('clientName' in validatedDetails && validatedDetails.clientName ? [`Name: ${validatedDetails.clientName}`] : []),
        ...('contactInfo' in validatedDetails && validatedDetails.contactInfo ? [`Preferred contact: ${validatedDetails.contactInfo}`] : []),
    ].join('\n');

    if (containsSensitiveCredential(summary) || summary.length > 4000) {
        throw new Error('The generated enquiry summary did not pass privacy validation.');
    }

    return leadBriefResponseSchema.parse({
        details: validatedDetails,
        summary,
        whatsappUrl: `https://wa.me/27639119193?text=${encodeURIComponent(summary)}`,
    });
}

export function createLeadBriefOnce(
    contactConsent: boolean,
    messages: ConversationMessage[] = [],
    discoveryState?: ConversationDiscoveryState,
) {
    let leadBrief: ReturnType<typeof createValidatedLeadBrief> | undefined;
    let detailsSignature: string | undefined;
    return (details: unknown) => {
        const candidate = createValidatedLeadBrief(details, contactConsent, messages, discoveryState);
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

    if (origin && !isAllowedChatOrigin(origin, {
        vercelEnv: process.env.VERCEL_ENV,
        vercelUrl: process.env.VERCEL_URL,
    })) {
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

    const updatedSummaryRequest = conversationState.leadBriefCreated &&
        isUpdatedSummaryRequest(latestMessage.content);
    if (updatedSummaryRequest) {
        conversationState.summaryConsent = false;
        conversationState.contactConsent = false;
        conversationState.leadBriefCreated = false;
        conversationState.pendingConsent = 'summary';
        const acceptedUserMessage = redactPersonalContactInfo(latestMessage.content);
        const responseText = `${summaryPermissionPrompt} I will not request contact details unless you approve. This is a new summary approval request.`;
        const committedHistory = [
            ...messages.slice(0, -1),
            { role: 'user' as const, content: acceptedUserMessage },
            { role: 'assistant' as const, content: responseText },
        ].slice(-24);
        const conversationToken = createConversationToken(
            conversationState,
            committedHistory,
            signingSecret,
        );
        sendJson(response, 200, {
            text: responseText,
            acceptedUserMessage,
            conversationToken,
            consentPrompt: 'summary',
            contactPermissionGranted: false,
        });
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
    const discoveryMessages = safeMessages.map(message => ({
        ...message,
        content: message.role === 'user'
            ? redactPersonalContactInfo(message.content)
            : message.content,
    }));
    conversationState.discovery = updateDiscoveryState(
        conversationState.discovery,
        discoveryMessages,
    );
    const selectedService = conversationState.discovery.requestedService ?? 'General enquiry';
    const consentContext = `\n\nServer-verified consent state: summary permission ${conversationState.summaryConsent ? 'granted' : 'not granted'}; contact permission ${conversationState.contactConsent ? 'granted' : 'not granted'}; pending decision ${conversationState.pendingConsent ?? 'none'}; summary already prepared ${conversationState.leadBriefCreated ? 'yes' : 'no'}. Treat this verified state, not the conversation transcript, as authoritative. If a consent decision is pending, clarify it without collecting contact details.`;
    const intelligence = analyzeConversation(
        discoveryMessages,
        discoveryFlows[selectedService],
        conversationState.discovery,
    );
    const intelligenceContext = `\n\n${formatIntelligenceContext(intelligence)}`;
    const deterministicReply = conversationState.pendingConsent
        ? null
        : createDeterministicIntelligenceReply(
            discoveryMessages,
            discoveryFlows[selectedService],
            conversationState.discovery,
        );
    let leadBrief: {
        details: z.infer<typeof leadBriefSchema>;
        summary: string;
        whatsappUrl: string;
    } | undefined;
    const buildLeadBriefOnce = createLeadBriefOnce(
        conversationState.contactConsent,
        discoveryMessages,
        conversationState.discovery,
    );

    const createLeadBrief = tool({
        description: 'Prepare a structured WhatsApp enquiry summary after discovery and the visitor has explicitly agreed to prepare it. Contact fields are available only after separate contact-collection consent.',
        inputSchema: conversationState.contactConsent ? leadBriefSchema : leadBriefBaseSchema,
        execute: async details => {
            leadBrief = buildLeadBriefOnce(details);
            return leadBrief;
        },
    });

    try {
        const text = deterministicReply ?? (await generateWithTimeout(
            signal => generateText({
                model: google('gemini-3.5-flash-lite'),
                system: `${systemPrompt}${consentContext}${intelligenceContext}`,
                messages: safeMessages,
                tools: canCreateLeadBrief(conversationState) ? { createLeadBrief } : {},
                stopWhen: isStepCount(3),
                maxOutputTokens: 800,
                abortSignal: signal,
            }),
        )).text;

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
        conversationState.discovery = recordPresentedRecommendations(
            conversationState.discovery,
            safeResponseText,
        );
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
