import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {
    createEmptyDiscoveryState,
    discoveryStateSchema,
} from './chat-intelligence.ts';

export const assistantGreeting = "Welcome to ReliaServe! I'm your digital IT consultant. How can we help your business today?";
export const summaryPermissionPrompt = 'Would you like me to prepare this enquiry summary for review and WhatsApp?';
export const contactPermissionPrompt = 'May I collect your name and a preferred contact method to include in the summary?';

const productionChatOrigins = new Set([
    'https://ireliaserve.co.za',
    'https://www.ireliaserve.co.za',
]);

export function isAllowedChatOrigin(
    origin: string,
    deployment: { vercelEnv?: string | undefined; vercelUrl?: string | undefined } = {},
): boolean {
    if (productionChatOrigins.has(origin) ||
        /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
        return true;
    }

    if (deployment.vercelEnv !== 'preview' || !deployment.vercelUrl) {
        return false;
    }

    const deploymentHost = deployment.vercelUrl;
    const hostnamePattern = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/i;
    if (!hostnamePattern.test(deploymentHost)) {
        return false;
    }

    try {
        const previewUrl = new URL(`https://${deploymentHost}`);
        return previewUrl.hostname === deploymentHost.toLowerCase() &&
            previewUrl.host === deploymentHost.toLowerCase() &&
            origin === previewUrl.origin;
    } catch {
        return false;
    }
}

const historyLimit = 23;
const conversationLifetimeMs = 2 * 60 * 60 * 1000;

const conversationStateSchema = z.object({
    version: z.literal(1),
    conversationId: z.string().uuid(),
    historyDigest: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    summaryConsent: z.boolean(),
    contactConsent: z.boolean(),
    pendingConsent: z.enum(['summary', 'contact']).nullable(),
    leadBriefCreated: z.boolean(),
    discovery: discoveryStateSchema.default(createEmptyDiscoveryState()),
    expiresAt: z.number().int().positive(),
}).strict().refine(state =>
    (!state.contactConsent || state.summaryConsent) &&
    (!state.leadBriefCreated || state.summaryConsent) &&
    (state.pendingConsent !== 'contact' || state.summaryConsent));

export type ChatMessage = { role: 'user' | 'assistant'; content: string };
export type ConversationState = Omit<z.infer<typeof conversationStateSchema>, 'historyDigest' | 'expiresAt'>;

const credentialAssignmentPattern = /\b(?:password|passwd|passphrase|api[\s_-]?key|client[\s_-]?secret|secret(?:[\s_-]?key)?|access[\s_-]?token|refresh[\s_-]?token|private[\s_-]?key|authorization|credential)\b\s*[:=]\s*(?:"([^"\r\n]{3,})"|'([^'\r\n]{3,})'|([^\s,;]{3,}))/gi;
const strongCredentialPatterns = [
    /\bAIza[0-9a-z_-]{30,}\b/i,
    /\bAKIA[0-9A-Z]{16}\b/,
    /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/,
    /\b(?:sk-[A-Za-z0-9_-]{20,}|hf_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{16,})\b/i,
    /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/i,
];
const bearerTokenPattern = /\bbearer\s+([a-z0-9._~+/-]{12,})/gi;
const placeholderCredentialValues = /^(?:<[^>]+>|\[redacted\]|redacted|removed|not[- ]?real|placeholder|example(?:[-_ ]?only)?|sample(?:[-_ ]?only)?|your(?:[-_ ][a-z0-9]+)*|x{3,}|[•*]{3,})$/i;
const credentialProcessWords = /^(?:ask|bearer|change|credential|credentials|keep|manage|never|please|protect|redact|remove|reset|rotate|secure|store|token|tokens|update|use|value|should|must|do|not)$/i;
const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const emailGlobalPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const phonePattern = /(?:^|[^\w])(\+?\d[\d\s().-]{7,}\d)(?!\w)/g;
const withdrawalPatterns = [
    /\b(?:withdraw|revoke|cancel)\b.{0,40}\b(?:consent|permission|my details|my data)\b/i,
    /\b(?:forget|delete|erase|clear|remove)\b.{0,40}\b(?:my|the)\s+(?:personal|contact|phone|email|name|enquiry|summary|chat|conversation|details|data)\b/i,
    /\b(?:stop storing|stop using|stop sharing)\b.{0,40}\b(?:my|the)\b/i,
    /\bchanged my mind\b.{0,40}\b(?:consent|permission|sharing|details|contact)\b/i,
    /\b(?:forget everything|delete everything i've shared|erase everything i've shared)\b/i,
    /\b(?:clear|reset|forget|start over)\b.{0,30}\b(?:this|the|my|our)\s+(?:chat|conversation|history|enquiry)\b/i,
    /\breset (?:this |the |my )?(?:chat|conversation|history)\b/i,
];
const negativeConsentPattern = /^(?:no\b|nope\b|not now\b|rather not\b|i(?:'d| would) rather not\b|no thanks\b|no thank you\b|i prefer not\b|i do not want\b|i don't want\b|i don't think so\b|not comfortable with that\b|without contact\b|please do not include\b|don't include\b|do not include\b|i decline\b)/i;
const affirmativeConsentPatterns = [
    /^(?:yes|yeah|yep|sure|okay|ok|absolutely)(?:[,\s]+(?:(?:please(?:\s+(?:do|prepare|create|include(?: it)?))?|go ahead|go for it|proceed|let's do it|that (?:would be|sounds) (?:helpful|great|good)|sounds (?:good|great)(?: to me)?|that's fine|that is fine|thank you))?)[.!]?$/i,
    /^(?:please (?:do|prepare|create|include(?: it)?)|go ahead|go for it|i agree|i consent|you may|sounds (?:good|great)(?: to me)?|that(?:'s| is) fine|that(?: would be| sounds) (?:helpful|great|good)|i(?:'d| would) (?:like|love) (?:that|it|you to (?:prepare|create|include|proceed)(?: it)?)|i(?:'d| would) appreciate (?:that|it|you (?:preparing|creating|including) it)|i(?:'d| would) be happy to (?:proceed|have you prepare it)|could you (?:please )?(?:prepare|create|include)(?: it)?|happy to (?:proceed|include|have you))[.!?]?$/i,
];

function digestHistory(messages: ChatMessage[]): string {
    return createHash('sha256')
        .update(JSON.stringify(messages.slice(-historyLimit)))
        .digest('base64url');
}

export function createInitialConversationState(): ConversationState {
    return {
        version: 1,
        conversationId: randomUUID(),
        summaryConsent: false,
        contactConsent: false,
        pendingConsent: null,
        leadBriefCreated: false,
        discovery: createEmptyDiscoveryState(),
    };
}

export function canCreateLeadBrief(state: ConversationState): boolean {
    return state.summaryConsent && !state.leadBriefCreated;
}

export function hasValidInitialHistory(messages: ChatMessage[]): boolean {
    return messages.length === 1 && messages[0]?.role === 'user' ||
        messages.length === 2 &&
        messages[0]?.role === 'assistant' &&
        messages[0]?.content === assistantGreeting &&
        messages[1]?.role === 'user';
}

export function createConversationToken(
    state: ConversationState,
    history: ChatMessage[],
    signingSecret: string,
    now = Date.now(),
): string {
    const claims = conversationStateSchema.parse({
        ...state,
        historyDigest: digestHistory(history),
        expiresAt: now + conversationLifetimeMs,
    });
    const encodedClaims = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const signature = createHmac('sha256', signingSecret).update(encodedClaims).digest('base64url');
    const token = `${encodedClaims}.${signature}`;
    if (token.length > 2048) {
        throw new Error('Signed conversation state exceeds the token size limit.');
    }
    return token;
}

export function verifyConversationToken(
    token: string,
    historyPrefix: ChatMessage[],
    signingSecret: string,
    now = Date.now(),
): ConversationState | null {
    if (token.length > 2048) {
        return null;
    }

    const tokenParts = token.split('.');
    const encodedClaims = tokenParts[0];
    const encodedSignature = tokenParts[1];
    const extraParts = tokenParts.slice(2);
    if (!encodedClaims || !encodedSignature || extraParts.length > 0) {
        return null;
    }

    const expectedSignature = createHmac('sha256', signingSecret).update(encodedClaims).digest();
    let suppliedSignature: Buffer;
    try {
        suppliedSignature = Buffer.from(encodedSignature, 'base64url');
    } catch {
        return null;
    }
    if (suppliedSignature.toString('base64url') !== encodedSignature ||
        suppliedSignature.length !== expectedSignature.length ||
        !timingSafeEqual(suppliedSignature, expectedSignature)) {
        return null;
    }

    try {
        const decodedClaims = Buffer.from(encodedClaims, 'base64url');
        if (decodedClaims.toString('base64url') !== encodedClaims) {
            return null;
        }
        const claims = conversationStateSchema.parse(JSON.parse(decodedClaims.toString('utf8')));
        if (claims.expiresAt <= now || claims.historyDigest !== digestHistory(historyPrefix)) {
            return null;
        }
        const { historyDigest: _historyDigest, expiresAt: _expiresAt, ...state } = claims;
        return state;
    } catch {
        return null;
    }
}

export function containsSensitiveCredential(value: string): boolean {
    if (strongCredentialPatterns.some(pattern => pattern.test(value))) {
        return true;
    }

    for (const match of value.matchAll(bearerTokenPattern)) {
        const token = match[1] ?? '';
        if (!placeholderCredentialValues.test(token) && !credentialProcessWords.test(token)) {
            return true;
        }
    }

    for (const match of value.matchAll(credentialAssignmentPattern)) {
        const credentialValue = match[1] ?? match[2] ?? match[3] ?? '';
        if (placeholderCredentialValues.test(credentialValue) || credentialProcessWords.test(credentialValue)) {
            continue;
        }
        return true;
    }
    return false;
}

function phoneCandidates(value: string): string[] {
    return [...value.matchAll(phonePattern)]
        .map(match => match[1] ?? '')
        .filter(candidate => {
            const digitCount = candidate.replace(/\D/g, '').length;
            return digitCount >= 9 && digitCount <= 15;
        });
}

export function containsPersonalContactInfo(value: string): boolean {
    return emailPattern.test(value) || phoneCandidates(value).length > 0;
}

export function redactPersonalContactInfo(value: string): string {
    const withoutEmail = value.replace(emailGlobalPattern, '[contact details withheld]');
    return withoutEmail.replace(phonePattern, (match, candidate: string) => {
        const digits = candidate.replace(/\D/g, '').length;
        return digits >= 9 && digits <= 15
            ? match.replace(candidate, '[contact details withheld]')
            : match;
    });
}

export function isConsentWithdrawal(value: string): boolean {
    return withdrawalPatterns.some(pattern => pattern.test(value));
}

export function classifyConsentReply(value: string): boolean | null {
    const normalized = value.trim().replace(/\s+/g, ' ');
    if (negativeConsentPattern.test(normalized)) {
        return false;
    }
    if (affirmativeConsentPatterns.some(pattern => pattern.test(normalized))) {
        return true;
    }
    return null;
}

export function advanceConsentState(
    state: ConversationState,
    latestMessage: string,
): { state: ConversationState; withdrawn: boolean } {
    if (isConsentWithdrawal(latestMessage)) {
        return {
            state: {
                ...state,
                summaryConsent: false,
                contactConsent: false,
                pendingConsent: null,
                leadBriefCreated: false,
                discovery: createEmptyDiscoveryState(),
            },
            withdrawn: true,
        };
    }

    if (!state.pendingConsent) {
        return { state, withdrawn: false };
    }

    const decision = classifyConsentReply(latestMessage);
    if (decision === null) {
        return { state, withdrawn: false };
    }

    if (state.pendingConsent === 'summary') {
        return {
            state: {
                ...state,
                summaryConsent: decision,
                contactConsent: false,
                pendingConsent: null,
            },
            withdrawn: false,
        };
    }

    return {
        state: {
            ...state,
            contactConsent: decision,
            pendingConsent: null,
        },
        withdrawn: false,
    };
}
