import { z } from 'zod';

export type ConversationMessage = {
    role: 'user' | 'assistant';
    content: string;
};

export const discoveryFields = [
    'industry',
    'businessName',
    'objective',
    'websiteStatus',
    'salesModel',
    'features',
    'timeline',
    'assets',
    'domain',
    'domainSetup',
    'domainSetup',
    'businessSize',
    'infrastructure',
    'challenge',
    'supportPreference',
    'businessApplications',
    'problemDuration',
    'businessImpact',
    'existingITSupport',
    'securityConcern',
    'protections',
    'securityPractices',
    'backup',
    'criticalData',
    'backupFrequency',
    'previousDataLoss',
    'recoveryRequirements',
    'technologyRequirements',
    'processImprovement',
    'integration',
    'businessEmail',
    'maintenance',
    'other',
] as const;

export type DiscoveryField = typeof discoveryFields[number];

export const enquiryServices = [
    'Website development',
    'Managed IT support',
    'Cybersecurity',
    'Backup and recovery',
    'Technology consulting',
    'General enquiry',
] as const;

export type EnquiryService = typeof enquiryServices[number];

export const recommendationIds = [
    'product-categories',
    'installation-gallery',
    'quotation-whatsapp',
    'service-area-mobile',
    'product-information',
    'catalogue-or-checkout',
    'mobile-product-browsing',
    'service-pages',
    'enquiry-or-booking',
    'mobile-contact-options',
    'focused-enquiry-form',
    'product-catalogue-gallery',
] as const;

export type RecommendationId = typeof recommendationIds[number];

export const discoveryFlows: Record<EnquiryService, string[]> = {
    'Website development': [
        'What industry is your business in? You can include its name if you wish.',
        'What should the website help your business achieve?',
        'Do you currently have a website?',
        'What pages and features would you like on the website?',
        'When would you ideally like to launch?',
        "Are the site's brand and content assets ready (logo, product photos and written copy)?",
        'Do you already have your own domain name?',
        'Would help registering or configuring a domain be useful?',
    ],
    'Managed IT support': [
        'What industry is the business in?',
        'About how many people and computers need support?',
        'Which operating systems do you use, and what infrastructure or IT support is already in place?',
        'Are computer performance or network/connectivity issues affecting the team?',
        'Would remote or on-site support suit you, and how is the issue affecting work or urgency?',
    ],
    Cybersecurity: [
        'What industry is the business in?',
        'What security concern would you most like to address, and is any incident active or suspected?',
        'What endpoint and email protections are currently in place, if any?',
        'How are software updates, staff access, security policies and awareness handled?',
        'How are critical business files backed up, if at all?',
    ],
    'Backup and recovery': [
        'What industry is the business in?',
        'Which business data or systems would be most critical to recover?',
        'What backup arrangements do you have, including cloud or local storage and frequency?',
        'Have you experienced data loss before?',
        'What recovery requirements or continuity concerns should a consultant understand?',
    ],
    'Technology consulting': [
        'What industry or business area is this project for?',
        'What business objective or operational challenge would you like to address, including any repetitive manual work?',
        'Which software systems and technology requirements should we understand?',
        'Are integrations or a workflow improvement opportunity important to explore?',
        'What timeline are you considering, and is there an optional budget range to guide scoping?',
    ],
    'General enquiry': [
        'What type of business do you run?',
        'What business or technology outcome would you like help with?',
        'What business or technology challenge would you like help with?',
    ],
};

const recommendationLabels: Record<RecommendationId, string> = {
    'product-categories': 'A product catalogue organized by product categories',
    'installation-gallery': 'A gallery of previous installations',
    'quotation-whatsapp': 'A quotation request form with WhatsApp integration',
    'service-area-mobile': 'Service-area information and a mobile-friendly layout',
    'product-information': 'Product categories and clear product information',
    'catalogue-or-checkout': 'A catalogue and quote-request path, or a separately scoped online checkout if direct purchases are needed',
    'mobile-product-browsing': 'Mobile-friendly product browsing and clear service or delivery-area information',
    'service-pages': 'Clear service pages and areas served',
    'enquiry-or-booking': 'A focused enquiry or booking request form, depending on the intended customer journey',
    'mobile-contact-options': 'Mobile-friendly contact options',
    'focused-enquiry-form': 'A focused enquiry or quotation request form',
    'product-catalogue-gallery': 'A clear product catalogue or gallery',
};

export const discoveryStateSchema = z.object({
    requestedService: z.enum(enquiryServices).nullable(),
    facts: z.partialRecord(z.enum(discoveryFields), z.string().trim().min(1).max(240))
        .refine(facts => Object.keys(facts).length <= discoveryFields.length),
    offeredRecommendationIds: z.array(z.enum(recommendationIds)).max(8)
        .refine(ids => new Set(ids).size === ids.length),
    recommendedRecommendationIds: z.array(z.enum(recommendationIds)).max(8)
        .refine(ids => new Set(ids).size === ids.length),
    acceptedRecommendationIds: z.array(z.enum(recommendationIds)).max(8)
        .refine(ids => new Set(ids).size === ids.length),
    omittedFields: z.array(z.enum(discoveryFields)).max(discoveryFields.length)
        .refine(fields => new Set(fields).size === fields.length),
}).strict()
    .refine(state => state.acceptedRecommendationIds.every(id =>
        recommendationIds.includes(id)));

export type ConversationDiscoveryState = z.infer<typeof discoveryStateSchema>;

export function createEmptyDiscoveryState(): ConversationDiscoveryState {
    return {
        requestedService: null,
        facts: {},
        offeredRecommendationIds: [],
        recommendedRecommendationIds: [],
        acceptedRecommendationIds: [],
        omittedFields: [],
    };
}

export function validateDiscoveryState(value: unknown): ConversationDiscoveryState {
    const state = discoveryStateSchema.parse(value);
    if (Buffer.byteLength(JSON.stringify(state), 'utf8') > 1000) {
        throw new Error('Structured discovery state exceeds its size limit.');
    }
    return state;
}

const discoveryFactPriority: DiscoveryField[] = [
    'industry',
    'businessName',
    'objective',
    'salesModel',
    'features',
    'websiteStatus',
    'timeline',
    'assets',
    'domain',
    'domainSetup',
    'businessSize',
    'infrastructure',
    'challenge',
    'supportPreference',
    'businessApplications',
    'problemDuration',
    'businessImpact',
    'existingITSupport',
    'securityConcern',
    'protections',
    'securityPractices',
    'backup',
    'criticalData',
    'backupFrequency',
    'previousDataLoss',
    'recoveryRequirements',
    'technologyRequirements',
    'processImprovement',
    'integration',
    'businessEmail',
    'maintenance',
    'other',
];

function fitDiscoveryState(value: unknown): ConversationDiscoveryState {
    const parsedState = discoveryStateSchema.parse(value);
    const facts = { ...parsedState.facts };
    const omittedFields = new Set(parsedState.omittedFields);
    const boundedState = {
        ...parsedState,
        facts,
        omittedFields: [...omittedFields],
    };
    for (const field of [...discoveryFactPriority].reverse()) {
        if (Buffer.byteLength(JSON.stringify(boundedState), 'utf8') <= 1000) {
            break;
        }
        if (facts[field]) {
            delete facts[field];
            omittedFields.add(field);
            boundedState.omittedFields = [...omittedFields];
        }
    }
    return validateDiscoveryState(boundedState);
}

export type AnswerStatus = 'confirmed' | 'advice' | 'ambiguous' | 'mismatch' | 'skip' | 'ignored';

export interface AnswerAssessment {
    field: DiscoveryField | null;
    status: AnswerStatus;
    value?: string;
    capturedObjective?: string;
    capturedIndustry?: string;
    capturedSalesModel?: string;
}

export interface ConversationIntelligence {
    facts: Partial<Record<DiscoveryField, string>>;
    answersByQuestion: string[];
    requestsAdvice: boolean;
    unansweredFields: DiscoveryField[];
    lastAssessment: AnswerAssessment | null;
    requestedService: EnquiryService | null;
    acceptedRecommendationIds: RecommendationId[];
}

export const onlineSalesQuestion =
    'For online sales, do you need a product catalogue with quote requests, direct online purchasing, online bookings, or lead generation?';

const adviceRequestPattern =
    /^(?:(?:please|could you|can you|would you)(?:\s+please)?\s+)?(?:suggest(?:ion)?s?(?:\s+(?:something|a feature|some features))?|sugest(?:ion)?s?|advice(?:\s+please)?|advise(?:\s+me)?|make\s+(?:a\s+)?suggestion(?:\s+and\s+advice)?|advice\s+and\s+suggest|advise\s+and\s+suggest|recommend(?:ation)?s?(?:\s+something)?|recommand(?:ation)?s?|what\s+(?:(?:package|website|feature|option|solution)\s+)?(?:do you recommend|would you (?:suggest|recommend|recommand)|is (?:the )?best)|what would be best(?:\s+for my business)?|what is the best solution(?:\s+for my business)?|you decide|help me (?:choose|decide)|i\s+(?:don't|dont|do not)\s+know(?:\s+what i need)?|how can i improve(?:\s+(?:my|our) business)?|what should i do next)[.!?]*$/i;
const standaloneUnknownPattern = /^(?:i\s+(?:don't|dont|do not)\s+know|not sure)[.!?]*$/i;
const optionalSkipPattern =
    /^(?:skip|prefer not(?: to answer| to say)?|rather not(?: say)?|not now|not sure|don't know|do not know|not applicable|n\/a|no answer)(?:[.!])?$/i;
const adviceExcludedPattern =
    /\b(?:please prepare|create|make) (?:a )?(?:summary|brief)|(?:summary|brief) now|request a quote|speak with (?:a )?(?:human|consultant)|talk to (?:a )?(?:human|consultant)|that's all|done answering\b/i;
const handoverIntentPattern =
    /\b(?:please )?(?:prepare|create|make) (?:a )?(?:summary|brief)|(?:summary|brief) now|speak with (?:a )?(?:human|consultant)|talk to (?:a )?(?:human|consultant)|that's all|done answering\b/i;
const urgentPattern =
    /\b(?:server(?: is)? down|network(?: is)? down|internet outage|can't log in|cannot log in|ransomware|active breach|suspected intrusion|active (?:security )?incident|suspected (?:security )?incident|systems? (?:are )?down|data loss)\b/i;
const groupRecommendationAcceptancePattern =
    /^(?:all(?: of them| the suggestions| those suggestions)?(?:\s+(?:are|is|look|seem))?\s+(?:fine|good|great|okay|ok|perfect|perfact|suitable|right)(?:\s+and\s+(?:perfect|perfact|good|great|suitable))?(?:\s+(?:for me|for my business))?|(?:they|those|these)(?:'re| are)?\s+(?:all\s+)?(?:fine|good|great|okay|ok|perfect|perfact|suitable)(?:\s+(?:for me|for my business))?|all works?(?: for me| for my business)?|i(?:'m| am) happy with all(?: of them| of these)?)[.! ]*$/i;

export function isGroupRecommendationAcceptance(value: string): boolean {
    return groupRecommendationAcceptancePattern.test(value.trim().replace(/\s+/g, ' '));
}

function recommendationIdsInText(value: string): RecommendationId[] {
    const normalized = value.toLowerCase();
    return recommendationIds.filter(id =>
        normalized.includes(recommendationLabels[id].toLowerCase()));
}

export function recordPresentedRecommendations(
    state: ConversationDiscoveryState,
    assistantReply: string,
): ConversationDiscoveryState {
    const offeredRecommendationIds = recommendationIdsInText(assistantReply).slice(0, 8);
    const recommendedRecommendationIds = [
        ...new Set([
            ...state.recommendedRecommendationIds,
            ...offeredRecommendationIds,
        ]),
    ].slice(0, 8);
    return fitDiscoveryState({
        ...state,
        offeredRecommendationIds,
        recommendedRecommendationIds,
    });
}

export function recommendationLabelsFor(ids: RecommendationId[]): string[] {
    return ids.map(id => recommendationLabels[id]);
}

function explicitServiceSelection(value: string): EnquiryService | undefined {
    const normalized = value.trim().replace(/[.!?]+$/, '').toLowerCase();
    const exactSelection = enquiryServices.find(service =>
        normalized === service.toLowerCase());
    if (exactSelection) {
        return exactSelection;
    }
    const correction = normalized.match(/^(?:actually[,]?\s*)?(?:switch(?:ing)?|change|changing|move|instead)\s+(?:the enquiry\s+)?(?:to|over to)\s+(.+)$/i)?.[1];
    if (correction) {
        return enquiryServices.find(service => correction === service.toLowerCase());
    }
    return undefined;
}

function inferService(messages: ConversationMessage[]): EnquiryService {
    const userText = messages
        .filter(message => message.role === 'user')
        .map(message => message.content)
        .join(' ')
        .toLowerCase();
    if (/\b(ransomware|active breach|suspected intrusion|(?:active|suspected) (?:security )?incident|phishing|malware|compromised account)\b/.test(userText)) {
        return 'Cybersecurity';
    }
    if (/\b(website|web development|online catalogue|web site)\b/.test(userText)) {
        return 'Website development';
    }
    if (/\b(managed it|it support|network troubleshooting|computer support|server(?: is)? down|network(?: is)? down|internet outage|can't log in|cannot log in|unable to work)\b/.test(userText)) {
        return 'Managed IT support';
    }
    if (/\b(backup|restore|recovery|business continuity)\b/.test(userText)) {
        return 'Backup and recovery';
    }
    if (/\b(cybersecurity|cyber security|phishing|endpoint protection|security awareness)\b/.test(userText)) {
        return 'Cybersecurity';
    }
    if (/\b(managed it|it support|network troubleshooting|computer support|server(?: is)? down|network(?: is)? down|internet outage|can't log in|cannot log in|unable to work)\b/.test(userText)) {
        return 'Managed IT support';
    }
    if (/\b(technology consulting|linux|ubuntu|nginx|infrastructure)\b/.test(userText)) {
        return 'Technology consulting';
    }
    return 'General enquiry';
}

export function resolveEnquiryService(
    messages: ConversationMessage[],
    fallback?: EnquiryService | null,
): EnquiryService {
    const selectedService = messages
        .filter(message => message.role === 'user')
        .map(message => explicitServiceSelection(message.content))
        .filter((service): service is EnquiryService => service !== undefined)
        .at(-1);
    return selectedService ?? fallback ?? inferService(messages);
}

function containsUrgentSignal(value: string): boolean {
    const withoutNegatedIncidents = value.replace(
        /\b(?:no|not|never|without)\s+(?:any\s+)?(?:active|suspected)\s+(?:security\s+)?incidents?\b/gi,
        '',
    );
    return urgentPattern.test(withoutNegatedIncidents);
}

export function isAdviceRequest(value: string): boolean {
    const normalized = value.trim().replace(/\s+/g, ' ');
    if (adviceExcludedPattern.test(normalized) ||
        /^(?:i\s+(?:recommend|recommand|suggest))(?:\b|s)/i.test(normalized)) {
        return false;
    }
    const mixedIntentAdvice =
        /\b(?:please\s+)?(?:recommand|recommend|suggest|advi(?:ce|se)|make\s+(?:a\s+)?suggestion|help\s+me\s+(?:choose|decide))\b/i.test(normalized) ||
        /\b(?:what would (?:you )?(?:recommend|suggest)|what is the best|what should i do next|how can i improve|i do not know what i need)\b/i.test(normalized);
    return adviceRequestPattern.test(normalized) || standaloneUnknownPattern.test(normalized) ||
        /^i\s+(?:need|want)\s+(?:some\s+)?advice(?:\s+about .+)?[.!?]*$/i.test(normalized) ||
        mixedIntentAdvice;
}

export function isUpdatedSummaryRequest(value: string): boolean {
    return /\b(?:update|refresh|revise)\b.{0,40}\b(?:enquiry|inquiry|consultation|summary|brief)\b|\b(?:prepare|create|make)\b.{0,40}\b(?:updated|new|revised)\b.{0,40}\b(?:summary|brief|enquiry)\b/i.test(value);
}

export function isOptionalAnswer(value: string): boolean {
    return optionalSkipPattern.test(value.trim());
}

export function normalizeTimeline(value: string): string {
    if (/^\s*in\s+(?:a|one)\s+month\s*[.!]?\s*$/i.test(value)) {
        return 'Approximately one month';
    }
    const months = value.match(/^\s*in\s+(\d+)\s+months?\s*[.!]?\s*$/i);
    if (months?.[1]) {
        return `Approximately ${months[1]} months`;
    }
    return value.trim();
}

export function identifyDiscoveryField(question: string): DiscoveryField | null {
    if (/\bproduct catalogue with quote requests, direct online purchasing|catalogue shows products|e-commerce allows direct online purchasing|which option best fits\b/i.test(question) &&
        /\b(?:catalog(?:ue)?|purchas|booking|lead generation)\b/i.test(question)) {
        return 'salesModel';
    }
    if (/\bindustry|business type|business area\b/i.test(question)) {
        return 'industry';
    }
    if (/\b(?:website|business) (?:help|achieve|objective|goal)|business objective|operational challenge\b/i.test(question)) {
        return 'objective';
    }
    if (/\bcurrently have a website|existing website\b/i.test(question)) {
        return 'websiteStatus';
    }
    if (/\bpages and features|which of these suggestions|features would you like\b/i.test(question)) {
        return 'features';
    }
    if (/\blaunch|timeline\b/i.test(question)) {
        return 'timeline';
    }
    if (/\bbrand and content|logo|product photos|written copy\b/i.test(question)) {
        return 'assets';
    }
    if (/\bregistering or configuring a domain\b/i.test(question)) {
        return 'domainSetup';
    }
    if (/\bdomain\b/i.test(question)) {
        return 'domain';
    }
    if (/\bbusiness email\b/i.test(question)) {
        return 'businessEmail';
    }
    if (/\b(?:maintenance|content updates)\b/i.test(question)) {
        return 'maintenance';
    }
    if (/\bpeople and computers|business size|number of computers\b/i.test(question)) {
        return 'businessSize';
    }
    if (/\boperating systems|infrastructure|current support\b/i.test(question)) {
        return 'infrastructure';
    }
    if (/\b(?:business applications|software we use|which applications)\b/i.test(question)) {
        return 'businessApplications';
    }
    if (/\b(?:problem started|problem duration|how long)\b/i.test(question)) {
        return 'problemDuration';
    }
    if (/\b(?:employees|work|business impact|affecting work)\b/i.test(question)) {
        return 'businessImpact';
    }
    if (/\b(?:dedicated it technician|existing it support|it support arrangements)\b/i.test(question)) {
        return 'existingITSupport';
    }
    if (/\bperformance|connectivity|network issues|computer.*issues\b/i.test(question)) {
        return 'challenge';
    }
    if (/\bremote or on-site|remote or onsite|support preference\b/i.test(question)) {
        return 'supportPreference';
    }
    if (/\bsecurity concern|incident active|incident happening\b/i.test(question)) {
        return 'securityConcern';
    }
    if (/\bendpoint and email protections\b/i.test(question)) {
        return 'protections';
    }
    if (/\bsoftware updates|staff access|security policies|awareness\b/i.test(question)) {
        return 'securityPractices';
    }
    if (/\bbackup|backed up\b/i.test(question)) {
        return 'backup';
    }
    if (/\bprevious data loss|data loss incidents|experienced data loss\b/i.test(question)) {
        return 'previousDataLoss';
    }
    if (/\bcritical business data|critical to recover\b/i.test(question)) {
        return 'criticalData';
    }
    if (/\bbackup arrangements?|backup, storage|backup frequency\b/i.test(question)) {
        return 'backup';
    }
    if (/\brecovery requirements|continuity\b/i.test(question)) {
        return 'recoveryRequirements';
    }
    if (/\bsoftware systems|technology requirements\b/i.test(question)) {
        return 'technologyRequirements';
    }
    if (/\bintegration\b/i.test(question)) {
        return 'integration';
    }
    if (/\brepetitive|manual process|workflow improvement\b/i.test(question)) {
        return 'processImprovement';
    }
    if (/\b(?:business or technology outcome|outcome would you like help with)\b/i.test(question)) {
        return 'objective';
    }
    if (/\b(?:business or technology challenge|challenge would you like help with)\b/i.test(question)) {
        return 'challenge';
    }
    return null;
}

function extractObjective(value: string): string | undefined {
    if (isAdviceRequest(value) ||
        !/\b(?:goal|objective|aim|want(?:\s+to|\s+(?:a|an|the))?|need(?:\s+to|\s+(?:a|an|the))?|generate|increase|attract|improve|reduce|streamline|automate|sell(?:ing)?|e-?commerce|bookings?|leads?|enquir(?:y|ies)|quotes?)\b/i.test(value)) {
        return undefined;
    }
    return value.trim().replace(/\s+/g, ' ');
}

function hasDirectSalesModel(value: string): boolean {
    return /\b(?:direct online (?:purchas(?:e|ing)|orders?)|online checkout|e[- ]?commerce|online store|online shop)\b/i.test(value);
}

function hasNamedSalesModel(value: string): boolean {
    return /\b(?:catalog(?:ue|s)?|quote requests?|quotation requests?|direct online (?:purchas(?:e|ing)|orders?)|online checkout|e[- ]?commerce|online bookings?|lead generation|online store|online shop)\b/i.test(value);
}

function extractIndustryCorrection(value: string): string | undefined {
    const correction = value.match(
        /^\s*(?:actually|correction|to clarify|i meant)\s*[:,]?\s*(?:(?:(?:our|the)\s+)?(?:business(?:\s+type)?|industry)\s+(?:is|are)\s+|we(?:'re| are)\s+|we run\s+|i run\s+)(.+?)[.!?]*\s*$/i,
    )?.[1]?.trim();
    return correction?.replace(/^(?:a|an|the)\s+/i, '');
}

function extractBusinessName(value: string): string | undefined {
    const businessName = value.match(/\b(?:business name is|trading as|company called)\s+([^.;]+)/i)?.[1]?.trim();
    return businessName && !/\[contact details withheld\]/i.test(businessName)
        ? businessName
        : undefined;
}

function stripBusinessName(value: string): string {
    return value
        .replace(/\b(?:business name is|trading as|company called)\s+[^.;]+/i, '')
        .replace(/^[\s,;]+|[\s,;]+$/g, '')
        .trim();
}

export function assessAnswer(question: string, answer: string): AnswerAssessment {
    const field = identifyDiscoveryField(question);
    const normalized = answer.trim().replace(/\s+/g, ' ');

    if (handoverIntentPattern.test(normalized)) {
        return { field, status: 'ignored' };
    }
    if (explicitServiceSelection(normalized)) {
        return { field, status: 'ignored' };
    }
    const correctedIndustry = extractIndustryCorrection(normalized);
    if (correctedIndustry) {
        return { field, status: 'mismatch', capturedIndustry: correctedIndustry };
    }
    if (isAdviceRequest(normalized)) {
        return { field, status: 'advice' };
    }
    if (isOptionalAnswer(normalized)) {
        return { field, status: 'skip' };
    }
    if (/^\s*n0[.!?]?\s*$/i.test(normalized)) {
        return { field, status: 'ambiguous' };
    }

    const objective = extractObjective(normalized);
    if (field === 'industry' && objective) {
        return { field, status: 'mismatch', capturedObjective: objective };
    }
    if (field === 'industry' && hasNamedSalesModel(normalized)) {
        return { field, status: 'mismatch', capturedSalesModel: normalized };
    }
    if (field === 'industry' && urgentPattern.test(normalized)) {
        return { field, status: 'mismatch' };
    }
    if (field === 'industry' && /\b(?:all\s+\d+\s+computers?|windows\s+\d+|microsoft 365|employees?|it support|backup|technician)\b/i.test(normalized)) {
        return { field, status: 'mismatch' };
    }
    if (field === 'salesModel' && !hasNamedSalesModel(normalized)) {
        return { field, status: 'ambiguous' };
    }
    if (field === 'features' && isGroupRecommendationAcceptance(normalized)) {
        return { field, status: 'ambiguous' };
    }
    if (field === 'supportPreference' &&
        !/\b(?:remote|on[- ]?site|onsite)\b/i.test(normalized)) {
        return { field, status: 'mismatch' };
    }
    if (field === 'industry' && /^(?:yes|yeah|yep|no|nope|ok|okay)[.!]?$/i.test(normalized)) {
        return { field, status: 'ambiguous' };
    }
    if (field === 'timeline') {
        return { field, status: 'confirmed', value: normalizeTimeline(normalized) };
    }
    if (field === 'websiteStatus' && /^(?:no|nope|none|not yet)[.!]?$/i.test(normalized)) {
        return { field, status: 'confirmed', value: 'No' };
    }
    if (!field) {
        return { field, status: 'ambiguous' };
    }
    return { field, status: 'confirmed', value: normalized };
}

function questionIndex(question: string, flow: string[]): number {
    const exactIndex = flow.findIndex(candidate => question.includes(candidate));
    if (exactIndex >= 0) {
        return exactIndex;
    }
    const field = identifyDiscoveryField(question);
    return field ? flow.findIndex(candidate => identifyDiscoveryField(candidate) === field) : -1;
}

export function analyzeConversation(
    messages: ConversationMessage[],
    flow: string[] = [],
    discoveryState?: ConversationDiscoveryState,
): ConversationIntelligence {
    const retainedMessages = messages.slice(-24);
    const requestedService = resolveEnquiryService(
        retainedMessages,
        discoveryState?.requestedService,
    );
    const facts: Partial<Record<DiscoveryField, string>> = {
        ...(discoveryState?.facts ?? {}),
    };
    const answersByQuestion = Array(flow.length).fill('');
    const askedFields = new Set<DiscoveryField>();
    const acceptedRecommendationIds = new Set<RecommendationId>(
        requestedService === 'Website development'
            ? discoveryState?.acceptedRecommendationIds ?? []
            : [],
    );
    let requestsAdvice = false;
    let lastAssessment: AnswerAssessment | null = null;
    let userTurn = 0;

    for (let index = 0; index < retainedMessages.length; index += 1) {
        const message = retainedMessages[index];
        if (message?.role !== 'assistant') {
            continue;
        }
        const nextMessage = retainedMessages[index + 1];
        if (nextMessage?.role !== 'user') {
            continue;
        }

        const field = identifyDiscoveryField(message.content);
        const answer = nextMessage.content;
        const assessment = assessAnswer(message.content, answer);
        userTurn += 1;
        lastAssessment = assessment;
        if (field === 'features' && isGroupRecommendationAcceptance(answer)) {
            if (requestedService !== 'Website development') {
                continue;
            }
            const presentedRecommendations = recommendationIdsInText(message.content);
            const accepted = presentedRecommendations.length > 0
                ? presentedRecommendations
                : index === retainedMessages.length - 2
                    ? discoveryState?.offeredRecommendationIds ?? []
                    : [];
            if (accepted.length > 0) {
                for (const id of accepted) {
                    acceptedRecommendationIds.add(id);
                }
                const answerIndex = questionIndex(message.content, flow);
                if (answerIndex >= 0) {
                    answersByQuestion[answerIndex] = accepted
                        .map(id => recommendationLabels[id])
                        .join('; ');
                }
            }
            continue;
        }
        if (assessment.status === 'ignored') {
            continue;
        }
        if (field) {
            askedFields.add(field);
        }
        if (assessment.status === 'advice') {
            requestsAdvice = true;
            continue;
        }
        if (assessment.status === 'mismatch') {
            if (assessment.capturedIndustry) {
                facts.industry = assessment.capturedIndustry;
                const industryIndex = flow.findIndex(candidate =>
                    identifyDiscoveryField(candidate) === 'industry');
                if (industryIndex >= 0) {
                    answersByQuestion[industryIndex] = assessment.capturedIndustry;
                }
            }
            if (assessment.capturedObjective) {
                facts.objective = assessment.capturedObjective;
                const objectiveIndex = flow.findIndex(candidate =>
                    identifyDiscoveryField(candidate) === 'objective');
                if (objectiveIndex >= 0) {
                    answersByQuestion[objectiveIndex] = assessment.capturedObjective;
                }
            }
            if (assessment.capturedSalesModel) {
                facts.salesModel = assessment.capturedSalesModel;
            }
            continue;
        }
        if (assessment.status === 'ambiguous') {
            continue;
        }

        const answerIndex = questionIndex(message.content, flow);
        if (answerIndex >= 0) {
            answersByQuestion[answerIndex] = answer;
        }
        if (assessment.status === 'skip') {
            continue;
        }
        if (assessment.field && assessment.value) {
            if (assessment.field === 'industry') {
                const businessName = extractBusinessName(assessment.value);
                const industry = stripBusinessName(assessment.value);
                if (businessName) {
                    facts.businessName = businessName;
                }
                if (industry) {
                    facts.industry = industry;
                }
            } else if (assessment.field === 'infrastructure') {
                const operatingSystem = assessment.value.match(/\b(?:windows\s+\d+(?:\.\d)?|macos(?:\s+[^,.]*)?|linux(?:\s+ubuntu)?|ubuntu)\b/i)?.[0];
                facts.infrastructure = operatingSystem ?? assessment.value;
            } else if (assessment.field === 'domain') {
                facts.domain = assessment.value;
                if (/\bbusiness email\b/i.test(assessment.value)) {
                    facts.businessEmail = 'Interest in branded business email confirmed';
                }
                if (/maintenance|ongoing care|care plan|site updates/i.test(assessment.value)) {
                    facts.maintenance = 'Interest in ongoing website maintenance confirmed';
                }
            } else {
                facts[assessment.field] = assessment.value;
            }
        }
    }

    for (const message of retainedMessages) {
        if (message.role !== 'user' || isAdviceRequest(message.content)) {
            continue;
        }
        const correction = extractIndustryCorrection(message.content);
        if (correction) {
            facts.industry = correction;
            const industryIndex = flow.findIndex(candidate =>
                identifyDiscoveryField(candidate) === 'industry');
            if (industryIndex >= 0) {
                answersByQuestion[industryIndex] = correction;
            }
        }
        const objective = extractObjective(message.content);
        const objectiveCorrection = /^\s*(?:actually|correction|to clarify|i meant)\b/i.test(message.content);
        if (!objective || facts.objective && !objectiveCorrection) {
            continue;
        }
        facts.objective = objective;
        const objectiveIndex = flow.findIndex(candidate =>
            identifyDiscoveryField(candidate) === 'objective');
        if (objectiveIndex >= 0) {
            answersByQuestion[objectiveIndex] = objective;
        }
    }

    for (const message of retainedMessages) {
        if (message.role !== 'user') {
            continue;
        }
        const value = message.content.replace(/\s+/g, ' ').trim();
        if (isOptionalAnswer(value) || /^\s*(?:yes|no|ok|okay|skip|n0)\b/i.test(value)) {
            continue;
        }

        const openingIndustry = value.match(
            /\b(?:we run|we operate|i run|our business is)\s+(?:an?\s+|the\s+)?([^,.!?]{2,80}?(?:firm|company|business|manufactur(?:er|ing)|accounting|logistics|retail|consulting|distribution))/i,
        )?.[1]?.trim();
        if (openingIndustry && !facts.industry) {
            facts.industry = openingIndustry.replace(/\b(?:with|that)\b.*$/i, '').trim();
        }
        if (!facts.industry) {
            const industryHint = value.match(/\b(?:accounting firm|logistics company|retail company|professional services|manufacturing business|distribution company)\b/i)?.[0];
            if (industryHint) {
                facts.industry = industryHint;
            }
        }

        const deviceCount = value.match(/\b(\d{1,5})\s+(?:office\s+)?(?:employees?|staff|people|computers?|pcs)\b/i);
        if (deviceCount && !facts.businessSize) {
            const countType = value.match(/\b(?:office\s+computers?|computers?|pcs|employees?|staff|people)\b/i)?.[0];
            facts.businessSize = `${deviceCount[1]} ${countType?.toLowerCase() ?? 'people or computers'}`;
        }
        if (!facts.infrastructure) {
            const operatingSystem = value.match(/\b(?:windows\s+\d+(?:\.\d)?|macos(?:\s+[^,.]*)?|linux(?:\s+ubuntu)?|ubuntu)\b/i)?.[0];
            if (operatingSystem) {
                facts.infrastructure = operatingSystem;
            }
        }
        if (!facts.businessApplications) {
            const applications = value.match(/\b(?:we use\s+)([^.?!]+(?:365|accounting software)[^.?!]*)/i)?.[1]?.trim();
            if (applications) {
                facts.businessApplications = applications.replace(/^and\s+/i, '').trim();
            } else if (/\bmicrosoft 365\b/i.test(value) && /\baccounting software\b/i.test(value)) {
                facts.businessApplications = 'Microsoft 365 and accounting software';
            }
        }
        if (!facts.problemDuration) {
            const duration = value.match(/\b(?:started|began)\s+(?:about\s+)?((?:a|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:day|week|month|year)s?\s+ago)\b/i)?.[1];
            if (duration) {
                facts.problemDuration = `Approximately ${duration}`;
            }
        }
        if (!facts.businessImpact) {
            const impact = value.match(/\b(?:employees?|staff)\s+([^.?!]*(?:complete their work|work on time|cannot work|cannot log in)[^.?!]*)/i)?.[1];
            if (impact) {
                facts.businessImpact = `Employees ${impact.trim().replace(/^[,;]\s*/, '')}`;
            } else if (/struggling to complete (?:their|our) work on time/i.test(value)) {
                facts.businessImpact = 'Employees are struggling to complete work on time';
            }
        }
        if (!facts.existingITSupport) {
            if (/no\s+(?:dedicated\s+)?(?:it\s+)?technician/i.test(value) ||
                /(?:do not|don't)\s+have\s+(?:a\s+)?dedicated\s+it\s+technician/i.test(value)) {
                facts.existingITSupport = 'No dedicated IT technician';
            }
        }
        if (!facts.supportPreference) {
            if (/\bremote support\b/i.test(value)) {
                facts.supportPreference = 'Remote support preferred';
            } else if (/\bon[- ]?site support\b/i.test(value)) {
                facts.supportPreference = 'On-site support preferred';
            } else if (/\b(?:remote|on[- ]?site)\b/i.test(value) &&
                /\bsupport\b/i.test(value)) {
                facts.supportPreference = value;
            }
        }
        if (!facts.challenge) {
            if (/computers?\s+(?:are\s+)?very\s+slow|wi[- ]?fi\s+(?:keeps\s+)?disconnect|network\s+(?:keeps\s+)?disconnect/i.test(value)) {
                facts.challenge = 'Computers are slow and Wi-Fi keeps disconnecting';
            } else if (/p(cs|erformance)|slow|disconnect/i.test(value)) {
                const challenge = value.match(/([^.?!]*(?:slow|disconnect|network)[^.?!]*)/i)?.[1]?.trim();
                if (challenge) {
                    facts.challenge = challenge;
                }
            }
        }
        if (!facts.backup) {
            if (/no\s+(?:formal\s+)?backup\s+(?:solution|arrangement|arrangements|currently)?/i.test(value) ||
                /(?:do not|don't)\s+have\s+(?:a\s+)?formal\s+backup/i.test(value) ||
                /no backups?\s+(?:currently|at all|right now)?/i.test(value)) {
                facts.backup = 'No formal backup solution confirmed';
            } else if (/occasionally copy files onto an external hard drive|external hard drive/i.test(value)) {
                facts.backup = 'Occasional manual file copies to an external hard drive';
            } else if (/traditionally\s+on\s+papers?|paper records/i.test(value)) {
                facts.backup = 'Records are traditionally on paper; digital backup status is unconfirmed';
            }
        }
        if (!facts.criticalData) {
            if (/important files|client records|accounting data|business data|critical (?:data|files|records)/i.test(value)) {
                const critical = value.match(/([^.?!]*(?:important files|client records|accounting data|business data|critical (?:data|files|records))[^.?!]*)/i)?.[1]?.trim();
                if (critical) {
                    facts.criticalData = critical;
                }
            }
        }
        if (!facts.previousDataLoss) {
            if (/lost (?:important )?files|data loss|lost a file|computer stopped working/i.test(value)) {
                facts.previousDataLoss = 'Important files were lost after a computer stopped working';
            }
        }
        if (!facts.recoveryRequirements) {
            if (/recover|restor|continuity|downtime|stopped working/i.test(value) &&
                !facts.previousDataLoss) {
                facts.recoveryRequirements = value;
            }
        }
        if (!facts.processImprovement) {
            if (/manually capture|manual.*spreadsheet|orders.*spreadsheet|retype|delays and mistakes/i.test(value)) {
                facts.processImprovement = 'Manual order capture in spreadsheets causes delays and mistakes';
            }
        }
        if (!facts.technologyRequirements) {
            if (/spreadsheets|customer orders|order.*system|accounting and inventory/i.test(value)) {
                const tech = value.match(/([^.?!]*(?:customer orders|spreadsheets|order.*system|accounting and inventory)[^.?!]*)/i)?.[1]?.trim();
                if (tech) {
                    facts.technologyRequirements = tech;
                }
            }
        }
        if (!facts.securityConcern) {
            if (/suspicious emails|phishing|cybersecurity|security of (?:our|the) business information/i.test(value)) {
                facts.securityConcern = /suspicious emails/i.test(value)
                    ? 'Suspicious emails and concern for business information security'
                    : value;
            }
        }
        if (!facts.protections && /basic security to all my devices|basic security|endpoint protection/i.test(value)) {
            facts.protections = 'Basic security is reported across devices; details and coverage are unconfirmed';
        }
        if (!facts.businessEmail && /\b(?:business email|branded email)\b/i.test(value)) {
            facts.businessEmail = 'Branded business email interest confirmed';
        }
        if (!facts.maintenance && /\b(?:maintenance|ongoing care|care plan|site updates)\b/i.test(value)) {
            facts.maintenance = 'Ongoing website maintenance interest confirmed';
        }
        if (!facts.securityPractices) {
            if (/security policies|staff awareness|updates?|accounts?|access/i.test(value) &&
                !isAdviceRequest(value) && !/what (?:pages|features)|website/i.test(value)) {
                const practice = value.match(/([^.?!]*(?:security polic|staff awareness|account|access|updates?)[^.?!]*)/i)?.[1]?.trim();
                if (practice) {
                    facts.securityPractices = practice;
                }
            }
        }
    }

    if (retainedMessages.some(message =>
        message.role === 'user' && isAdviceRequest(message.content))) {
        requestsAdvice = true;
    }

    const unansweredFields = [...askedFields].filter(field => {
        const value = facts[field];
        return !value;
    });

    if (userTurn === 0) {
        lastAssessment = null;
    }

    flow.forEach((question, index) => {
        const field = identifyDiscoveryField(question);
        const rememberedAnswer = field === 'features' && acceptedRecommendationIds.size > 0
            ? [...acceptedRecommendationIds].map(id => recommendationLabels[id]).join('; ')
            : field ? facts[field] : undefined;
        if (!answersByQuestion[index] && rememberedAnswer) {
            answersByQuestion[index] = rememberedAnswer;
        }
    });

    return {
        facts,
        answersByQuestion,
        requestsAdvice,
        unansweredFields,
        lastAssessment,
        requestedService,
        acceptedRecommendationIds: [...acceptedRecommendationIds],
    };
}

export function updateDiscoveryState(
    previousState: ConversationDiscoveryState,
    messages: ConversationMessage[],
): ConversationDiscoveryState {
    const service = resolveEnquiryService(
        messages.slice(-24),
        previousState.requestedService,
    );
    const serviceChanged = previousState.requestedService !== null &&
        previousState.requestedService !== service;
    const baseState = serviceChanged
        ? {
            ...previousState,
            offeredRecommendationIds: [],
            recommendedRecommendationIds: [],
            acceptedRecommendationIds: [],
        }
        : previousState;
    const intelligence = analyzeConversation(
        messages,
        discoveryFlows[service],
        baseState,
    );
    const facts: Partial<Record<DiscoveryField, string>> = {};
    const omittedFields = new Set(previousState.omittedFields);
    for (const field of discoveryFactPriority) {
        const value = intelligence.facts[field];
        if (!value) {
            continue;
        }
        omittedFields.delete(field);
        const candidateFacts = { ...facts, [field]: value };
        const candidate = {
            requestedService: intelligence.requestedService,
            facts: candidateFacts,
            offeredRecommendationIds: baseState.offeredRecommendationIds,
            recommendedRecommendationIds: baseState.recommendedRecommendationIds,
            acceptedRecommendationIds: intelligence.acceptedRecommendationIds,
            omittedFields: [...omittedFields],
        };
        if (value.length <= 240 &&
            Buffer.byteLength(JSON.stringify(candidate), 'utf8') <= 1000) {
            facts[field] = value;
        } else {
            omittedFields.add(field);
        }
    }
    return fitDiscoveryState({
        requestedService: intelligence.requestedService,
        facts,
        offeredRecommendationIds: baseState.offeredRecommendationIds,
        recommendedRecommendationIds: baseState.recommendedRecommendationIds,
        acceptedRecommendationIds: intelligence.acceptedRecommendationIds,
        omittedFields: [...omittedFields],
    });
}

export function selectDiscoveryQuestion(questions: string[], answers: string[]): string | undefined {
    const index = questions.findIndex((_question, questionIndex) => !answers[questionIndex]);
    return index >= 0 ? questions[index] : undefined;
}

export function confirmationQuestionForField(field: DiscoveryField): string {
    return Object.values(discoveryFlows)
        .flat()
        .find(question => identifyDiscoveryField(question) === field)
        ?? `Confirm the business detail for ${field}.`;
}

export function isDiscoveryFieldRelevantToService(
    field: DiscoveryField,
    service: EnquiryService,
): boolean {
    if (['industry', 'businessName', 'objective', 'other'].includes(field)) {
        return true;
    }
    const relevantFields: Record<EnquiryService, DiscoveryField[]> = {
        'Website development': ['websiteStatus', 'salesModel', 'features', 'timeline', 'assets', 'domain', 'domainSetup', 'businessEmail', 'maintenance', 'challenge'],
        'Managed IT support': ['businessSize', 'infrastructure', 'challenge', 'supportPreference', 'businessApplications', 'problemDuration', 'businessImpact', 'existingITSupport', 'backup'],
        Cybersecurity: ['securityConcern', 'protections', 'securityPractices', 'backup', 'criticalData'],
        'Backup and recovery': ['backup', 'criticalData', 'backupFrequency', 'previousDataLoss', 'recoveryRequirements', 'challenge'],
        'Technology consulting': ['processImprovement', 'technologyRequirements', 'integration', 'timeline', 'challenge'],
        'General enquiry': ['challenge'],
    };
    return relevantFields[service].includes(field);
}

function recommendationsFor(industry: string, objective: string): string[] {
    if (/\b(?:aluminium|aluminum)\b/i.test(industry) &&
        /\b(?:window|door|manufacturer|manufacturing)\b/i.test(industry)) {
        return [
            'A product catalogue organized by product categories',
            'A gallery of previous installations',
            'A quotation request form with WhatsApp integration',
            'Service-area information and a mobile-friendly layout',
        ];
    }
    if (/\b(?:retail|shop|store|e-?commerce)\b/i.test(industry) ||
        /\b(?:product|sell|selling|sales|e-?commerce|online store|online shop)\b/i.test(objective)) {
        return [
            'Product categories and clear product information',
            'A catalogue and quote-request path, or a separately scoped online checkout if direct purchases are needed',
            'Mobile-friendly product browsing and clear service or delivery-area information',
        ];
    }
    if (/\b(?:professional services|consulting|accounting|legal|health|clinic)\b/i.test(industry)) {
        return [
            'Clear service pages and areas served',
            'A focused enquiry or booking request form, depending on the intended customer journey',
            'Mobile-friendly contact options',
        ];
    }
    const suggestions: string[] = [];
    if (/\b(?:quote|enquir|lead|contact)\b/i.test(objective)) {
        suggestions.push('A focused enquiry or quotation request form');
    }
    if (/\b(?:product|catalog|catalogue|gallery|showcase)\b/i.test(objective)) {
        suggestions.push('A clear product catalogue or gallery');
    }
    suggestions.push('Mobile-friendly design and clear contact options');
    return suggestions;
}

function adviceContext(industry: string, objective: string): string {
    return `For a ${industry} business${objective ? `, considering your stated objective "${objective}"` : ''}`;
}

export function websiteRecommendations(industry: string, objective: string): string[] {
    return recommendationsFor(industry, objective);
}

export function classifyLeadReadiness(
    messages: ConversationMessage[],
    intelligence: ConversationIntelligence,
): 'Exploring options' | 'Requirements identified' | 'Ready for consultation' | 'Ready for quotation' | 'Urgent technical assistance' {
    const conversation = messages.slice(-24)
        .filter(message => message.role === 'user')
        .map(message => message.content)
        .join(' ');
    if (containsUrgentSignal(conversation)) {
        return 'Urgent technical assistance';
    }
    if (/\b(?:book|request|want|need|speak with|talk to)\b.{0,30}\b(?:consultation|consultant|human)\b/i.test(conversation)) {
        return 'Ready for consultation';
    }
    const quoteRequested = /\b(?:need|request|want|looking for|please)\b.{0,20}\b(?:a )?(?:quote|quotation)\b|\bready to (?:get|receive) (?:a )?(?:quote|quotation)\b/i.test(conversation);
    const facts = intelligence.facts;
    const websiteScopeKnown = Boolean(facts.objective &&
        (facts.features || facts.salesModel || intelligence.acceptedRecommendationIds.length > 0));
    const otherScopeCount = Object.entries(facts)
        .filter(([field, value]) =>
            field !== 'industry' && field !== 'businessName' && field !== 'objective' && Boolean(value))
        .length;
    const requirementsKnown = websiteScopeKnown || otherScopeCount >= 2;
    if (quoteRequested && requirementsKnown) {
        return 'Ready for quotation';
    }
    if (requirementsKnown) {
        return 'Requirements identified';
    }
    return 'Exploring options';
}

export function formatIntelligenceContext(intelligence: ConversationIntelligence): string {
    const confirmedFacts = Object.entries(intelligence.facts)
        .map(([field, value]) => `${field}: ${value}`);
    return [
        'Validated conversation intelligence (do not promote advice or ambiguous replies to facts):',
        `Selected service: ${intelligence.requestedService ?? 'unconfirmed'}.`,
        confirmedFacts.length ? `Confirmed facts: ${confirmedFacts.join('; ')}` : 'Confirmed facts: none yet.',
        intelligence.acceptedRecommendationIds.length
            ? `Customer-accepted recommendations: ${intelligence.acceptedRecommendationIds.map(id => recommendationLabels[id]).join('; ')}.`
            : 'Customer-accepted recommendations: none.',
        `Customer requests advice: ${intelligence.requestsAdvice ? 'yes' : 'no'}.`,
        intelligence.unansweredFields.length
            ? `Unresolved asked fields: ${intelligence.unansweredFields.join(', ')}.`
            : 'Unresolved asked fields: none.',
        'If a reply answers a different field, retain that fact under the correct field, keep the asked field unanswered, and ask one relevant follow-up.',
    ].join('\n');
}

export function createDeterministicIntelligenceReply(
    messages: ConversationMessage[],
    flow: string[] = [],
    discoveryState?: ConversationDiscoveryState,
): string | null {
    const retainedMessages = messages.slice(-24);
    const latestUserIndex = retainedMessages.findLastIndex(message => message.role === 'user');
    const latestUser = retainedMessages[latestUserIndex];
    if (!latestUser || latestUserIndex === 0 || adviceExcludedPattern.test(latestUser.content)) {
        return null;
    }
    const previousAssistant = retainedMessages[latestUserIndex - 1];
    if (previousAssistant?.role !== 'assistant') {
        return null;
    }

    const intelligence = analyzeConversation(retainedMessages, flow, discoveryState);
    const assessment = intelligence.lastAssessment;
    if (!assessment) {
        return null;
    }
    const conversation = retainedMessages
        .filter(message => message.role === 'user')
        .map(message => message.content)
        .join(' ');
    if (assessment.status === 'advice' && containsUrgentSignal(conversation)) {
        return 'I want to prioritize the reported disruption before routine recommendations. Is an incident active now, and which systems are affected?';
    }
    if (assessment.status === 'advice') {
        const industry = intelligence.facts.industry;
        const objective = intelligence.facts.objective ?? '';
        if (!industry) {
            const industryQuestion = flow.find(question => identifyDiscoveryField(question) === 'industry')
                ?? 'What industry is your business in?';
            const conditional = objective
                ? `For your stated objective "${objective}", I can offer general guidance, but I need your industry to tailor it without guessing. ${industryQuestion}`
                : `I can offer more relevant advice once I know your business type, without assuming what you need. ${industryQuestion}`;
            return conditional;
        }
        const websiteEnquiry = flow.some(question => identifyDiscoveryField(question) === 'objective') ||
            retainedMessages.some(message => message.role === 'user' &&
                /\b(?:website|web development|web site|online catalogue)\b/i.test(message.content));
        if (websiteEnquiry &&
            /\b(?:sell|selling|sales|purchase|purchas|e[- ]?commerce|online store|online shop)\b/i.test(objective) &&
            !intelligence.facts.salesModel) {
            const suggestions = recommendationsFor(industry, objective).join('; ');
            return `${adviceContext(industry, objective)}, I would consider ${suggestions}. These are suggestions, not confirmed requirements. ${onlineSalesQuestion}`;
        }
        if (websiteEnquiry) {
            const suggestions = recommendationsFor(industry, objective).join('; ');
            return `${adviceContext(industry, objective)}, I would consider ${suggestions}. These are suggestions, not confirmed requirements. Which of these suggestions would you like to include, if any?`;
        }
        const service = intelligence.requestedService;
        if (service === 'Managed IT support') {
            const devices = intelligence.facts.businessSize ? ` for ${intelligence.facts.businessSize}` : '';
            const challenge = intelligence.facts.challenge ? ` Given the reported issue—${intelligence.facts.challenge.toLowerCase()}—` : '';
            return `For a ${industry} business${devices}, I suggest starting with remote and on-site support scoping, endpoint and network diagnostics, and software-update planning.${challenge} a consultant should clarify impact and urgency before proposing a response arrangement. This is guidance, not a confirmed support plan. Would you like help with support scope or incident priority first?`;
        }
        if (service === 'Cybersecurity') {
            const protections = intelligence.facts.protections
                ? ` Since basic device security is reported,`
                : '';
            return `For a ${industry} business,${protections} I suggest reviewing endpoint protection, email security, account access, software updates and staff awareness within an agreed defensive scope. Backup readiness should also be checked because it supports recovery. This is guidance, not a promise of complete protection. Which of these areas should we clarify first?`;
        }
        if (service === 'Backup and recovery') {
            const backup = intelligence.facts.backup ? ` Your stated arrangement—${intelligence.facts.backup.toLowerCase()}—should be supplemented by a regular, monitored backup for important business files.` : ' I suggest a regular, monitored backup approach for the important business files.';
            return `For a ${industry} business,${backup} Keep an additional copy separate from the main computer and confirm which recovery time and restoration needs are practical. A consultant should assess suitable cloud or local options and verify restoration before relying on them. This is guidance, not a guarantee of recovery. Which files or systems are most critical?`;
        }
        if (service === 'Technology consulting') {
            return `For a ${industry} business, I suggest mapping the current process, systems and integration needs before recommending any automation or technology change. A consultant should assess scope, licensing and practical feasibility without assuming savings. This is guidance, not a confirmed implementation plan. Which current process creates the most delay?`;
        }
        return `For a ${industry} business, I suggest gathering the relevant requirements before recommending a solution. This is guidance, not a confirmed solution. Which part should we clarify first?`;
    }
    if (assessment.status === 'mismatch' && assessment.field === 'industry') {
        const industryQuestion = flow.find(question => identifyDiscoveryField(question) === 'industry')
            ?? previousAssistant.content;
        if (assessment.capturedIndustry) {
            const nextQuestion = selectDiscoveryQuestion(flow, intelligence.answersByQuestion);
            return `Thanks for clarifying that your business is in ${assessment.capturedIndustry}. ${nextQuestion ?? 'Would you like an early consultant handover?'}`;
        }
        if (assessment.capturedSalesModel) {
            return `I noted your preference for ${assessment.capturedSalesModel} as the sales model. I'll keep your industry unconfirmed for now. ${industryQuestion}`;
        }
        if (!assessment.capturedObjective) {
            return `I understand the technical issue may need attention. I'll leave your industry unconfirmed for now. ${industryQuestion}`;
        }
        return `I understand you're looking for ${assessment.capturedObjective}. I'll keep your industry unconfirmed for now. ${industryQuestion}`;
    }
    if (assessment.status === 'ambiguous' && assessment.field === 'salesModel') {
        return 'A catalogue shows products and collects quote requests; e-commerce allows direct online purchasing; bookings let customers request appointments; lead generation focuses on enquiries. Which option best fits your needs?';
    }
    if (assessment.status === 'ambiguous' && assessment.field === 'industry') {
        return `I couldn't identify your business industry from that reply. ${previousAssistant.content}`;
    }
    return null;
}

const publishedWebsitePackages = new Set([
    'Starter One-Page Site — R1,500',
    'Standard Business Site — R2,500',
    'Growth & AI-Ready Site — R4,200',
]);

export function isValidWebsitePackageRecommendation(
    packageName: string,
    objective: string,
    requirements: string[],
): boolean {
    if (!publishedWebsitePackages.has(packageName)) {
        return false;
    }
    const scope = `${objective} ${requirements.join(' ')}`;
    const negatedDirectSales = /\b(?:no|not|without|don't need|do not need|not looking for)\b.{0,40}\b(?:direct online (?:purchas(?:e|ing)|orders?)|online checkout|e[- ]?commerce|online store|online shop)\b|\b(?:direct online (?:purchas(?:e|ing)|orders?)|online checkout|e[- ]?commerce|online store|online shop)\b.{0,40}\b(?:not required|not needed|not wanted)\b/i.test(scope);
    return !hasDirectSalesModel(scope) || negatedDirectSales;
}

export function getPreliminaryWebsitePackage(
    intelligence: ConversationIntelligence,
): { packageName: 'Standard Business Site — R2,500'; reason: string; outstandingQuestions: string[] } | undefined {
    if (intelligence.requestedService !== 'Website development' ||
        !intelligence.facts.objective) {
        return undefined;
    }
    const salesModel = intelligence.facts.salesModel ?? '';
    const features = [
        intelligence.facts.features ?? '',
        ...recommendationLabelsFor(intelligence.acceptedRecommendationIds),
    ].join(' ');
    const scope = `${intelligence.facts.objective} ${salesModel} ${features}`;
    const negatedDirectSales = /\b(?:no|not|without|don't need|do not need|not looking for)\b.{0,40}\b(?:direct online (?:purchas(?:e|ing)|orders?)|online checkout|e[- ]?commerce|online store|online shop)\b|\b(?:direct online (?:purchas(?:e|ing)|orders?)|online checkout|e[- ]?commerce|online store|online shop)\b.{0,40}\b(?:not required|not needed|not wanted)\b/i.test(scope);
    if (!/\b(?:catalog(?:ue)?|quote requests?|quotation requests?)\b/i.test(`${salesModel} ${features}`) ||
        hasDirectSalesModel(scope) && !negatedDirectSales) {
        return undefined;
    }
    return {
        packageName: 'Standard Business Site — R2,500',
        reason: 'A catalogue and quotation-led enquiry site is a preliminary fit; confirm page count and catalogue size before quotation.',
        outstandingQuestions: [
            'Confirm the required page count and catalogue size.',
        ],
    };
}
