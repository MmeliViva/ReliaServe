import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const summaryPermissionPrompt = 'Would you like me to prepare this enquiry summary for review and WhatsApp?';
const contactPermissionPrompt = 'May I collect your name and a preferred contact method to include in the summary?';
const greeting = "Welcome to ReliaServe! I'm your digital IT consultant. How can we help your business today?";
const localSigningSecret = 'local-only-chatbot-mock-signing-secret-not-for-production';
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
const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const phonePattern = /(?:^|[^\w])(\+?\d[\d\s().-]{7,}\d)(?!\w)/g;
const affirmativeConsentPatterns = [
    /^(?:yes|yeah|yep|sure|okay|ok|absolutely)(?:[,\s]+(?:(?:please(?:\s+(?:do|prepare|create|include(?: it)?))?|go ahead|go for it|proceed|let's do it|that (?:would be|sounds) (?:helpful|great|good)|sounds (?:good|great)(?: to me)?|that's fine|that is fine|thank you))?)[.!]?$/i,
    /^(?:please (?:do|prepare|create|include(?: it)?)|go ahead|go for it|i agree|i consent|you may|sounds (?:good|great)(?: to me)?|that(?:'s| is) fine|that(?: would be| sounds) (?:helpful|great|good)|i(?:'d| would) (?:like|love) (?:that|it|you to (?:prepare|create|include|proceed)(?: it)?)|i(?:'d| would) appreciate (?:that|it|you (?:preparing|creating|including) it)|i(?:'d| would) be happy to (?:proceed|have you prepare it)|could you (?:please )?(?:prepare|create|include)(?: it)?|happy to (?:proceed|include|have you))[.!?]?$/i,
];
const negativeConsentPattern = /^(?:no\b|nope\b|not now\b|rather not\b|i(?:'d| would) rather not\b|no thanks\b|no thank you\b|i prefer not\b|i do not want\b|i don't want\b|i don't think so\b|not comfortable with that\b|without contact\b|please do not include\b|don't include\b|do not include\b|i decline\b)/i;
const withdrawalPattern = /\b(?:withdraw|revoke|cancel)\b.{0,40}\b(?:consent|permission|my details|my data)\b|\b(?:forget|delete|erase|clear|remove)\b.{0,40}\b(?:my|the)\s+(?:personal|contact|phone|email|name|enquiry|summary|chat|conversation|details|data)\b|\b(?:stop storing|stop using|stop sharing)\b.{0,40}\b(?:my|the)\b|\bchanged my mind\b.{0,40}\b(?:consent|permission|sharing|details|contact)\b|\b(?:forget everything|delete everything i've shared|erase everything i've shared)\b|\b(?:clear|reset|forget|start over)\b.{0,30}\b(?:this|the|my|our)\s+(?:chat|conversation|history|enquiry)\b|\breset (?:this |the |my )?(?:chat|conversation|history)\b/i;

function isPlaceholderCredential(value) {
    return placeholderCredentialValues.test(value);
}

function containsSensitiveCredential(value) {
    if (strongCredentialPatterns.some(pattern => pattern.test(value))) {
        return true;
    }
    for (const match of value.matchAll(bearerTokenPattern)) {
        const token = match[1] ?? '';
        if (!isPlaceholderCredential(token) && !credentialProcessWords.test(token)) {
            return true;
        }
    }
    for (const match of value.matchAll(credentialAssignmentPattern)) {
        const credential = match[1] ?? match[2] ?? match[3] ?? '';
        if (!isPlaceholderCredential(credential) && !credentialProcessWords.test(credential)) {
            return true;
        }
    }
    return false;
}

function containsPersonalContactInfo(value) {
    if (emailPattern.test(value)) {
        emailPattern.lastIndex = 0;
        return true;
    }
    emailPattern.lastIndex = 0;
    return [...value.matchAll(phonePattern)].some(match => {
        const digitCount = (match[1] ?? '').replace(/\D/g, '').length;
        return digitCount >= 9 && digitCount <= 15;
    });
}

function redactPersonalContactInfo(value) {
    emailPattern.lastIndex = 0;
    const withoutEmail = value.replace(emailPattern, '[contact details withheld]');
    return withoutEmail.replace(phonePattern, (match, candidate) => {
        const digitCount = candidate.replace(/\D/g, '').length;
        return digitCount >= 9 && digitCount <= 15
            ? match.replace(candidate, '[contact details withheld]')
            : match;
    });
}

function historyDigest(messages) {
    return createHash('sha256').update(JSON.stringify(messages.slice(-23))).digest('base64url');
}

function createConversationToken(state, history) {
    const claims = { ...state, historyDigest: historyDigest(history) };
    const encoded = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const signature = createHmac('sha256', localSigningSecret).update(encoded).digest('base64url');
    return `${encoded}.${signature}`;
}

function verifyConversationToken(token, historyPrefix) {
    if (typeof token !== 'string' || token.length > 2048) {
        return null;
    }
    const parts = token.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
        return null;
    }
    const expected = createHmac('sha256', localSigningSecret).update(parts[0]).digest();
    const supplied = Buffer.from(parts[1], 'base64url');
    if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
        return null;
    }
    try {
        const claims = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
        if (claims.version !== 1 || claims.historyDigest !== historyDigest(historyPrefix)) {
            return null;
        }
        delete claims.historyDigest;
        return claims;
    } catch {
        return null;
    }
}

function createInitialConversationState() {
    return {
        version: 1,
        conversationId: 'local-mock',
        summaryConsent: false,
        contactConsent: false,
        pendingConsent: null,
        leadBriefCreated: false,
        contactStart: null,
    };
}

function hasValidInitialHistory(messages) {
    return messages.length === 1 && messages[0].role === 'user' ||
        messages.length === 2 &&
        messages[0].role === 'assistant' &&
        messages[0].content === greeting &&
        messages[1].role === 'user';
}

function classifyConsentReply(value) {
    const normalized = value.trim().replace(/\s+/g, ' ');
    if (negativeConsentPattern.test(normalized)) {
        return false;
    }
    return affirmativeConsentPatterns.some(pattern => pattern.test(normalized)) ? true : null;
}

const discoveryFlows = {
    'Website development': [
        'What type of business do you run?',
        'What should the website help your business achieve?',
        'How many pages do you expect it to need?',
        'What functionality would be useful, such as a contact form or product catalogue?',
        'Do you already have a domain name?',
    ],
    'Managed IT support': [
        'What type of business is it?',
        'How many employees need IT support?',
        'How many computers, phones and other work devices do they use?',
        'What does your current IT environment look like?',
        'What technical challenge is affecting the team most?',
    ],
    Cybersecurity: [
        'What type of business are you protecting?',
        'What security concern is most important to address?',
        'What endpoint or email protections are already in place?',
        'How are important business files currently backed up?',
        'Would staff security-awareness guidance be useful?',
    ],
    'Backup and recovery': [
        'What type of business is this for?',
        'What business data would be most important to recover?',
        'How are those files backed up today, if at all?',
        'What recovery time or restoration requirements do you have?',
    ],
    'Technology consulting': [
        'What type of business or project is this for?',
        'What technology environment are you working with?',
        'What outcome are you hoping to achieve?',
    ],
    'General enquiry': [
        'What type of business do you run?',
        'What business or technology challenge would you like help with?',
    ],
};

const serviceOptions = Object.keys(discoveryFlows);
const mimeTypes = {
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.ico': 'image/x-icon',
    '.jpeg': 'image/jpeg',
    '.jpg': 'image/jpeg',
    '.js': 'text/javascript; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
    '.woff2': 'font/woff2',
};
const maximumRequestBytes = 64 * 1024;

function sendJson(response, statusCode, payload) {
    response.writeHead(statusCode, {
        'Cache-Control': 'no-store',
        'Content-Type': 'application/json; charset=utf-8',
    });
    response.end(JSON.stringify(payload));
}

function isValidChatRequest(payload) {
    return payload &&
        typeof payload === 'object' &&
        Object.keys(payload).every(key => key === 'messages' || key === 'conversationToken') &&
        Array.isArray(payload.messages) &&
        payload.messages.length > 0 &&
        payload.messages.length <= 24 &&
        payload.messages.every(message =>
            message &&
            (message.role === 'user' || message.role === 'assistant') &&
            typeof message.content === 'string' &&
            message.content.trim().length > 0 &&
            message.content.length <= 3000) &&
        payload.messages[payload.messages.length - 1].role === 'user' &&
        (payload.conversationToken === undefined ||
            typeof payload.conversationToken === 'string' && payload.conversationToken.length <= 2048);
}

function findService(userMessages) {
    for (const message of userMessages) {
        const option = serviceOptions.find(service => message.trim().toLowerCase() === service.toLowerCase());
        if (option) {
            return { service: option, selectedAt: userMessages.indexOf(message) };
        }
    }

    const text = userMessages.join(' ').toLowerCase();
    if (/\b(ransomware|active breach|suspected intrusion|phishing|malware|compromised account)\b/.test(text)) {
        return { service: 'Cybersecurity', selectedAt: -1 };
    }
    if (/\b(website|web development|online catalogue|web site)\b/.test(text)) {
        return { service: 'Website development', selectedAt: -1 };
    }
    if (/\b(backup|restore|recovery|business continuity)\b/.test(text)) {
        return { service: 'Backup and recovery', selectedAt: -1 };
    }
    if (/\b(cybersecurity|cyber security|phishing|endpoint protection|security awareness)\b/.test(text)) {
        return { service: 'Cybersecurity', selectedAt: -1 };
    }
    if (/\b(managed it|it support|network troubleshooting|computer support|server(?: is)? down|network(?: is)? down|internet outage|can't log in|cannot log in|unable to work)\b/.test(text)) {
        return { service: 'Managed IT support', selectedAt: -1 };
    }
    if (/\b(technology consulting|linux|ubuntu|nginx|infrastructure)\b/.test(text)) {
        return { service: 'Technology consulting', selectedAt: -1 };
    }
    return { service: 'General enquiry', selectedAt: -1 };
}

function getDiscoveryAnswers(userMessages, service, selectedAt, messages = []) {
    const urgentSignalPattern = /\b(server(?: is)? down|network(?: is)? down|internet outage|can't log in|cannot log in|ransomware|active breach|suspected intrusion|systems? (?:are )?down)\b/i;
    const urgentPromptPattern = /Which systems are affected|Is a security incident happening right now/i;
    const ignoredUserIndexes = new Set();
    const urgentPromptIndexes = messages
        .map((message, index) => message.role === 'assistant' && urgentPromptPattern.test(message.content) ? index : -1)
        .filter(index => index >= 0);

    if (urgentPromptIndexes.length > 0) {
        userMessages.forEach((message, index) => {
            if (index !== selectedAt && urgentSignalPattern.test(message)) {
                ignoredUserIndexes.add(index);
            }
        });
        for (const promptIndex of urgentPromptIndexes) {
            const answerIndex = messages.findIndex((message, index) => index > promptIndex && message.role === 'user');
            if (answerIndex >= 0) {
                ignoredUserIndexes.add(messages.slice(0, answerIndex + 1).filter(message => message.role === 'user').length - 1);
            }
        }
    }

    const retainedIndexes = userMessages
        .map((_message, index) => index)
        .filter(index => !ignoredUserIndexes.has(index));
    const retainedSelectedAt = selectedAt >= 0
        ? retainedIndexes.indexOf(selectedAt)
        : -1;
    const start = retainedSelectedAt >= 0 ? retainedSelectedAt + 1 : 0;
    return retainedIndexes
        .slice(start, start + discoveryFlows[service].length)
        .map(index => userMessages[index]);
}

function makeLeadBrief(service, answers, contactValues = []) {
    const requirementLabels = {
        'Website development': ['Website objective:', 'Pages:', 'Functionality:', 'Domain:'],
        'Managed IT support': ['Employees:', 'Devices:', 'Current IT environment:', 'Main technical challenge:'],
        Cybersecurity: ['Main security concern:', 'Existing protections:', 'Backup arrangements:', 'Security awareness:'],
        'Backup and recovery': ['Important business data:', 'Current backup arrangements:', 'Recovery requirements:'],
        'Technology consulting': ['Technology environment:', 'Desired outcome:'],
        'General enquiry': ['Business or technology challenge:'],
    };
    const requirements = answers.slice(1).map((answer, index) =>
        `${requirementLabels[service][index] ?? 'Additional requirement:'} ${answer}`);
    if (requirements.length === 0) {
        requirements.push('The client would like to discuss requirements with a consultant.');
    }

    const details = {
        businessType: answers[0] || 'Not provided',
        requestedService: service,
        requirements,
        recommendedNextSteps: 'A ReliaServe consultant should confirm scope and suitable next steps.',
    };
    if (contactValues[0]) {
        details.clientName = contactValues[0];
    }
    if (contactValues[1]) {
        details.businessName = contactValues[1];
    }
    if (contactValues[2]) {
        details.contactInfo = contactValues[2];
    }

    const generalFields = [
        details.businessType,
        ...details.requirements,
        details.recommendedNextSteps,
    ];
    if (generalFields.some(value => containsSensitiveCredential(value) || containsPersonalContactInfo(value)) ||
        containsSensitiveCredential(JSON.stringify(details))) {
        throw new Error('Generated mock summary failed privacy validation.');
    }

    const summary = [
        'ReliaServe client enquiry',
        `Business type: ${details.businessType}`,
        `Requested service: ${details.requestedService}`,
        'Requirements:',
        ...details.requirements.map(requirement => `- ${requirement}`),
        `Recommended next steps: ${details.recommendedNextSteps}`,
        ...(details.clientName ? [`Name: ${details.clientName}`] : []),
        ...(details.businessName ? [`Business name: ${details.businessName}`] : []),
        ...(details.contactInfo ? [`Preferred contact: ${details.contactInfo}`] : []),
    ].join('\n');

    return {
        details,
        summary,
        whatsappUrl: `https://wa.me/27639119113?text=${encodeURIComponent(summary)}`,
    };
}

function makeMockReply(messages, state) {
    const latestMessage = messages[messages.length - 1].content;
    if (withdrawalPattern.test(latestMessage)) {
        return {
            text: 'Understood. I cleared the previous enquiry and contact details from this chat. No WhatsApp message was sent.',
            clearConversation: true,
        };
    }

    if (state.leadBriefCreated) {
        return { text: 'An enquiry summary has already been prepared in this conversation. Use the WhatsApp button to review and send it.' };
    }

    if (state.pendingConsent) {
        const decision = classifyConsentReply(latestMessage);
        if (decision === null) {
            return {
                text: state.pendingConsent === 'summary'
                    ? 'Please choose whether you would like a summary prepared.'
                    : 'Please choose whether contact details may be included.',
                consentPrompt: state.pendingConsent,
            };
        }

        if (state.pendingConsent === 'summary') {
            state.pendingConsent = null;
            if (!decision) {
                state.summaryConsent = false;
                return { text: 'No problem. You can contact a ReliaServe consultant through contact.html when you are ready.' };
            }
            state.summaryConsent = true;
            state.pendingConsent = 'contact';
            return {
                text: `${contactPermissionPrompt} You can also receive it without contact details.`,
                consentPrompt: 'contact',
            };
        }

        state.pendingConsent = null;
        if (!decision) {
            state.contactConsent = false;
            const userMessages = messages.filter(message => message.role === 'user').map(message => message.content);
            const { service, selectedAt } = findService(userMessages);
            const answers = getDiscoveryAnswers(userMessages, service, selectedAt, messages);
            state.leadBriefCreated = true;
            return {
                text: 'Your summary is ready to review. It does not include contact details.',
                leadBrief: makeLeadBrief(service, answers),
            };
        }

        state.contactConsent = true;
        state.contactStart = messages.length;
        return { text: 'What name should I use to prepare the summary?' };
    }

    if (state.summaryConsent && state.contactConsent) {
        const contactValues = messages.slice(state.contactStart)
            .filter(message => message.role === 'user')
            .map(message => message.content);
        if (contactValues.length === 0) {
            return { text: 'What name should I use?' };
        }
        if (contactValues.length === 1) {
            return { text: 'What business name should I include?' };
        }
        if (contactValues.length === 2) {
            return { text: 'What is your preferred contact method, such as a phone number or email address?' };
        }

        const userMessages = messages.filter(message => message.role === 'user').map(message => message.content);
        const { service, selectedAt } = findService(userMessages);
        const answers = getDiscoveryAnswers(userMessages, service, selectedAt, messages);
        state.leadBriefCreated = true;
        return {
            text: 'Your summary is ready to review. Check it before choosing whether to send it on WhatsApp.',
            leadBrief: makeLeadBrief(service, answers, contactValues),
        };
    }

    if (state.summaryConsent) {
        const userMessages = messages.filter(message => message.role === 'user').map(message => message.content);
        const { service, selectedAt } = findService(userMessages);
        const answers = getDiscoveryAnswers(userMessages, service, selectedAt, messages);
        state.leadBriefCreated = true;
        return {
            text: 'Your summary is ready to review. It does not include contact details.',
            leadBrief: makeLeadBrief(service, answers),
        };
    }

    const userMessages = messages.filter(message => message.role === 'user').map(message => message.content);
    const { service, selectedAt } = findService(userMessages);
    const answers = getDiscoveryAnswers(userMessages, service, selectedAt, messages);
    const flow = discoveryFlows[service];
    const joinedMessages = userMessages.join(' ').toLowerCase();
    const priorAssistantMessages = messages.filter(message => message.role === 'assistant').map(message => message.content);
    if (/\b(server(?: is)? down|network(?: is)? down|internet outage|can't log in|cannot log in|ransomware|active breach|suspected intrusion|systems? (?:are )?down)\b/.test(joinedMessages) &&
        !priorAssistantMessages.some(message => message.includes('Which systems are affected'))) {
        return {
            text: service === 'Cybersecurity'
                ? 'Is a security incident happening right now, and which systems appear affected?'
                : 'Which systems are affected, and is anyone currently unable to work?',
        };
    }

    if (answers.length < flow.length) {
        const nextQuestion = flow[answers.length];
        if (service === 'Website development' && answers.length === 1) {
            return { text: `Thanks for sharing that your business is in ${answers[0]}. ${nextQuestion}` };
        }
        return { text: nextQuestion };
    }

    state.pendingConsent = 'summary';
    return {
        text: `Thanks, I understand the ${service.toLowerCase()} requirements for your ${answers[0]}. A consultant should confirm the scope before recommending a solution. ${summaryPermissionPrompt} I will not request contact details unless you approve.`,
        consentPrompt: 'summary',
    };
}

async function readJsonBody(request, response) {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of request) {
        bytes += chunk.length;
        if (bytes > maximumRequestBytes) {
            sendJson(response, 413, { error: 'The chat request is too large.' });
            return null;
        }
        chunks.push(chunk);
    }

    try {
        return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
        sendJson(response, 400, { error: 'Request body must be valid JSON.' });
        return null;
    }
}

function isAllowedStaticPath(pathname) {
    const segments = pathname.split(/[\\/]+/).filter(Boolean);
    if (segments.some(segment => segment === '..' || segment.startsWith('.') ||
        ['api', 'node_modules', 'tests'].includes(segment.toLowerCase()))) {
        return false;
    }

    const first = segments[0]?.toLowerCase();
    if (segments.length === 1 && /\.html?$/i.test(segments[0])) {
        return true;
    }
    if (segments.length === 1 && segments[0] === 'favicon.svg') {
        return true;
    }
    return ['assets', 'css', 'images', 'js', 'resources'].includes(first) &&
        Boolean(mimeTypes[extname(segments.at(-1) ?? '').toLowerCase()]);
}

async function serveStatic(pathname, response) {
    let decodedPath;
    try {
        decodedPath = decodeURIComponent(pathname);
    } catch {
        sendJson(response, 400, { error: 'Invalid local file path.' });
        return;
    }

    if (!isAllowedStaticPath(decodedPath)) {
        sendJson(response, 404, { error: 'Not found.' });
        return;
    }

    const filePath = resolve(projectRoot, `.${decodedPath}`);
    const relativePath = relative(projectRoot, filePath);
    if (relativePath.startsWith(`..${sep}`) || relativePath === '..') {
        sendJson(response, 404, { error: 'Not found.' });
        return;
    }

    try {
        const fileInfo = await stat(filePath);
        if (!fileInfo.isFile()) {
            sendJson(response, 404, { error: 'Not found.' });
            return;
        }
        const content = await readFile(filePath);
        response.writeHead(200, {
            'Cache-Control': 'no-store',
            'Content-Length': content.length,
            'Content-Type': mimeTypes[extname(filePath).toLowerCase()] ?? 'application/octet-stream',
            'X-Content-Type-Options': 'nosniff',
        });
        response.end(content);
    } catch (error) {
        if (error?.code === 'ENOENT' || error?.code === 'EACCES') {
            sendJson(response, 404, { error: 'Not found.' });
            return;
        }
        throw error;
    }
}

async function handleChatRequest(request, response, unavailable) {
    if (request.method === 'OPTIONS') {
        response.writeHead(204, { Allow: 'POST, OPTIONS' });
        response.end();
        return;
    }
    if (request.method !== 'POST') {
        response.writeHead(405, {
            Allow: 'POST, OPTIONS',
            'Cache-Control': 'no-store',
            'Content-Type': 'application/json; charset=utf-8',
        });
        response.end(JSON.stringify({ error: 'Method not allowed. Use POST.' }));
        return;
    }

    const payload = await readJsonBody(request, response);
    if (payload === null) {
        return;
    }
    if (!isValidChatRequest(payload)) {
        sendJson(response, 400, { error: 'Please send a valid chat message and conversation history.' });
        return;
    }
    if (payload.messages.some(message =>
        message.role === 'user' && containsSensitiveCredential(message.content))) {
        sendJson(response, 400, { error: 'Please remove passwords, API keys or confidential information before continuing.' });
        return;
    }
    let state = payload.conversationToken
        ? verifyConversationToken(payload.conversationToken, payload.messages.slice(0, -1))
        : hasValidInitialHistory(payload.messages)
            ? createInitialConversationState()
            : null;
    if (!state) {
        sendJson(response, 409, { error: 'This conversation could not be verified. Start a new conversation and try again.' });
        return;
    }
    if (unavailable) {
        sendJson(response, 503, { error: 'The local mock API is configured to simulate an unavailable service.' });
        return;
    }

    const lastIndex = payload.messages.length - 1;
    const acceptedUserMessage = state.contactConsent
        ? payload.messages[lastIndex].content
        : redactPersonalContactInfo(payload.messages[lastIndex].content);
    const messages = payload.messages.map((message, index) => ({
        ...message,
        content: !state.contactConsent && message.role === 'user'
            ? index === lastIndex ? acceptedUserMessage : redactPersonalContactInfo(message.content)
            : message.content,
    }));
    const result = makeMockReply(messages, state);
    if (result.clearConversation) {
        sendJson(response, 200, result);
        return;
    }
    const responseText = result.text;
    const committedHistory = [
        ...messages.slice(0, -1),
        { role: 'user', content: acceptedUserMessage },
        { role: 'assistant', content: responseText },
    ].slice(-24);
    const conversationToken = createConversationToken(state, committedHistory);
    sendJson(response, 200, {
        ...result,
        acceptedUserMessage,
        conversationToken,
        consentPrompt: state.pendingConsent,
        contactPermissionGranted: state.contactConsent,
    });
}

async function handleRequest(request, response, unavailable) {
    const requestUrl = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (requestUrl.pathname === '/api/chat') {
        await handleChatRequest(request, response, unavailable);
        return;
    }
    if (requestUrl.pathname.startsWith('/api/')) {
        sendJson(response, 404, { error: 'Not found.' });
        return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
        sendJson(response, 405, { error: 'Method not allowed.' });
        return;
    }
    await serveStatic(requestUrl.pathname === '/' ? '/index.html' : requestUrl.pathname, response);
}

export function createLocalChatServer({ unavailable = false } = {}) {
    return createServer((request, response) => {
        handleRequest(request, response, unavailable).catch(error => {
            console.error('Local chatbot mock failed:', error instanceof Error ? error.name : 'UnknownError');
            if (!response.headersSent) {
                sendJson(response, 500, { error: 'The local mock server encountered an error.' });
            } else {
                response.destroy();
            }
        });
    });
}

const isDirectExecution = process.argv[1] &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) {
    const unavailable = process.argv.includes('--unavailable');
    const port = process.env.CHATBOT_MOCK_PORT === undefined
        ? 4173
        : Number(process.env.CHATBOT_MOCK_PORT);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        console.error('CHATBOT_MOCK_PORT must be an integer between 1 and 65535.');
        process.exitCode = 1;
    } else {
        const server = createLocalChatServer({ unavailable });
        server.on('error', error => {
            console.error('Local chatbot mock could not start:', error.message);
            process.exitCode = 1;
        });
        server.listen(port, '127.0.0.1', () => {
            const mode = unavailable ? ' (simulated unavailable API)' : '';
            console.info(`Local chatbot mock${mode}: http://127.0.0.1:${port}/`);
        });
    }
}
