import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    analyzeConversation,
    classifyLeadReadiness,
    createDeterministicIntelligenceReply,
    createEmptyDiscoveryState,
    discoveryFlows,
    getPreliminaryWebsitePackage,
    confirmationQuestionForField,
    isDiscoveryFieldRelevantToService,
    isUpdatedSummaryRequest,
    isAdviceRequest,
    isOptionalAnswer,
    normalizeTimeline,
    onlineSalesQuestion,
    recommendationLabelsFor,
    recordPresentedRecommendations,
    resolveEnquiryService,
    selectDiscoveryQuestion,
    updateDiscoveryState,
    websiteRecommendations,
} from '../../api/chat-intelligence.ts';
import {
    advanceConsentState,
    classifyConsentReply,
    createConversationToken as signConversationToken,
    createInitialConversationState as createSecureInitialConversationState,
    hasValidInitialHistory,
    isConsentWithdrawal,
    redactPersonalContactInfo,
    verifyConversationToken as verifySecureConversationToken,
} from '../../api/chat-security.ts';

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
const directQuestionPattern = /\b(how much|price|pricing|cost|deposit|how long|turnaround|website packages?|care plan|monthly fee|package options)\b/i;
const handoverRequestPattern = /\b(?:prepare|create|make) (?:a )?(?:summary|brief)|(?:summary|brief) now|request a quote|speak with (?:a )?(?:human|consultant)|talk to (?:a )?(?:human|consultant)|that's all|done answering\b/i;
const ambiguousNoPattern = /^\s*n0[.!?]?\s*$/i;
const urgentSignalPattern = /\b(server(?: is)? down|network(?: is)? down|internet outage|can't log in|cannot log in|ransomware|active breach|suspected intrusion|active (?:security )?incident|suspected (?:security )?incident|systems? (?:are )?down|data loss)\b/i;
const urgentPromptPattern = /which systems are affected|is a security incident happening right now|which systems appear affected/i;
const onlineSalesIntentPattern = /\b(?:sell|selling|sales|purchase|purchas(?:e|ing)|e[- ]?commerce|online store|online shop)\b/i;

function hasUrgentSignal(value) {
    const withoutNegatedIncidents = value.replace(
        /\b(?:no|not|never|without)\s+(?:any\s+)?(?:active|suspected)\s+(?:security\s+)?incidents?\b/gi,
        '',
    );
    return urgentSignalPattern.test(withoutNegatedIncidents);
}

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

function findService(messages, discoveryState) {
    return {
        service: resolveEnquiryService(messages, discoveryState?.requestedService),
    };
}

function discoverySafeMessages(messages) {
    return messages.map(message => ({
        ...message,
        content: message.role === 'user'
            ? redactPersonalContactInfo(message.content)
            : message.content,
    }));
}

function getDiscoveryAnswers(service, messages, discoveryState) {
    const flow = discoveryFlows[service];
    return analyzeConversation(discoverySafeMessages(messages), flow, discoveryState).answersByQuestion;
}

function getNextQuestionIndex(answers, flow) {
    const nextQuestion = selectDiscoveryQuestion(flow, answers);
    return nextQuestion ? flow.indexOf(nextQuestion) : -1;
}

function getOnlineSalesAnswer(messages, discoveryState) {
    return analyzeConversation(discoverySafeMessages(messages), [], discoveryState).facts.salesModel ?? '';
}

function isOnlineSalesModelKnown(text) {
    return /\b(?:catalog(?:ue|s)?|quote requests?|quotation requests?|direct online (?:purchas(?:e|ing)|orders?)|e[- ]?commerce|online bookings?|lead generation)\b/i.test(text);
}

function getIndustryRecommendations(industry, objective) {
    return websiteRecommendations(industry, objective);
}

function getServiceAdviceRecommendation(service) {
    return service === 'Managed IT support'
        ? 'start by listing the affected devices and recurring support issues so a consultant can scope practical support'
        : service === 'Cybersecurity'
            ? 'review endpoint and email protections, update practices and staff guidance within an agreed defensive scope'
            : service === 'Backup and recovery'
                ? 'identify the critical data and recovery time the business needs; a consultant must assess backup and recovery options'
                : 'map the current process and systems first so a consultant can assess a suitable approach without assuming automation or savings';
}

function isOptionalSkip(value) {
    return typeof value === 'string' && isOptionalAnswer(value);
}

function getLeadReadiness(service, messages, discoveryState) {
    const intelligence = analyzeConversation(discoverySafeMessages(messages), discoveryFlows[service], discoveryState);
    return classifyLeadReadiness(messages, intelligence);
}

function getAdditionalServiceRequirements(service, answers, messages) {
    const conversation = messages
        .filter(message => message.role === 'user')
        .map(message => message.content)
        .join(' ')
        .toLowerCase();
    const recommendations = [];
    if (service === 'Website development') {
        if (/\b(?:no|do not have|don't have|need|without|looking for|require)\b.{0,30}\bdomain\b|\bdomain\b.{0,30}\b(?:not yet|not registered|need setup)\b/.test(conversation)) {
            recommendations.push('Domain setup help is listed in the published website packages; provider renewal fees should be confirmed.');
        }
        if (/\b(?:maintenance|ongoing care|care plan|site updates)\b/.test(conversation)) {
            recommendations.push('The published Growth package mentions a priority care option; confirm its scope and any pricing with a consultant.');
        }
    }
    if (service === 'Managed IT support' &&
        /\b(?:no|without|not|never)\b.{0,24}\b(?:backup|backups|security|cybersecurity|endpoint protection)\b/.test(conversation)) {
        recommendations.push('Backup and recovery planning may be relevant to the stated protection gap; a consultant should assess the requirements.');
    }
    if (service === 'Managed IT support' &&
        /\b(?:security concern|security issue|phishing|malware|suspicious email)\b/.test(conversation)) {
        recommendations.push('Cybersecurity guidance may be relevant to the stated concern; confirm an agreed assessment scope with a consultant.');
    }
    if (service === 'Cybersecurity' &&
        /\b(?:no|without|not|never)\b.{0,24}\b(?:backup|backups)\b/.test(conversation)) {
        recommendations.push('Backup and recovery planning may be relevant to the stated data-protection gap; a consultant should assess the requirements.');
    }
    if (service === 'Backup and recovery' &&
        /\b(?:continuity|business disruption|keep operating|continue operating)\b/.test(conversation)) {
        recommendations.push('Business continuity planning is a published service area; detailed requirements need consultant assessment.');
    }
    if (service === 'Technology consulting' &&
        /\b(?:manual|repetitive|repeats|re-enter|spreadsheet process|automation)\b/.test(conversation)) {
        recommendations.push('A consultant can assess the stated process-improvement opportunity; no automation capability or savings are assumed.');
    }
    return recommendations;
}

function makeLeadBrief(service, answers, contactValues = [], messages = [], discoveryState) {
    const safeMessages = discoverySafeMessages(messages);
    const intelligence = analyzeConversation(safeMessages, discoveryFlows[service], discoveryState);
    service = intelligence.requestedService ?? service;
    const facts = intelligence.facts;
    const fieldLabels = {
        websiteStatus: 'Existing website',
        salesModel: 'Online sales model',
        features: 'Confirmed website features',
        assets: 'Brand and content readiness',
        domain: 'Domain requirement',
        domainSetup: 'Domain setup assistance',
        businessEmail: 'Business email requirement',
        maintenance: 'Website maintenance requirement',
        businessSize: 'Business size and computer count',
        infrastructure: 'Operating systems, infrastructure and current support',
        challenge: 'Current challenge',
        supportPreference: 'Support preference and disruption',
        businessApplications: 'Business applications',
        problemDuration: 'Problem duration',
        businessImpact: 'Business impact',
        existingITSupport: 'Existing IT support arrangements',
        securityConcern: 'Security concern and incident status',
        protections: 'Endpoint and email protections',
        securityPractices: 'Updates, access, policies and staff awareness',
        backup: 'Current backup arrangements',
        criticalData: 'Critical business data',
        previousDataLoss: 'Previous data loss',
        recoveryRequirements: 'Recovery and continuity requirements',
        technologyRequirements: 'Software and technology requirements',
        processImprovement: 'Process improvement opportunity',
        integration: 'Integration requirements',
    };
    const requirements = Object.entries(fieldLabels)
        .flatMap(([field, label]) => {
            if (!isDiscoveryFieldRelevantToService(field, service)) {
                return [];
            }
            const value = facts[field];
            if (field === 'websiteStatus' &&
                /\b(?:outdated|replac|updat|chang)\w*\b/i.test(value ?? '')) {
                return [];
            }
            return value ? [`${label}: ${value}`] : [];
        });
    requirements.push(
        ...(service === 'Website development'
            ? recommendationLabelsFor(discoveryState?.acceptedRecommendationIds ?? [])
                .map(label => `Customer-confirmed feature: ${label}`)
            : []),
    );
    if (service === 'Website development' &&
        /\b(?:business email|branded email)\b/i.test(facts.domain ?? '')) {
        requirements.push('Business email: The customer expressed interest in branded business email; confirm scope.');
    }
    if (service === 'Website development' &&
        /\b(?:maintenance|ongoing care|care plan|site updates)\b/i.test(facts.domain ?? '')) {
        requirements.push('Website maintenance: The customer expressed interest; confirm available scope and pricing.');
    }
    const details = {
        requestedService: service,
        leadReadiness: getLeadReadiness(service, messages, discoveryState),
        recommendedNextSteps: service === 'Website development'
            ? 'Confirm the final page, feature and domain scope, then provide a written quotation and implementation timeline.'
            : service === 'Managed IT support'
                ? 'Confirm affected devices, support preference, backup needs and urgency, then agree a scoped response and support arrangement.'
                : service === 'Cybersecurity'
                    ? 'Confirm incident status, endpoint and email protections, access practices and backup readiness, then arrange an agreed defensive assessment.'
                    : service === 'Backup and recovery'
                        ? 'Confirm the critical data, backup storage and frequency, and acceptable recovery time, then assess an appropriately scoped backup and restoration plan.'
                        : service === 'Technology consulting'
                            ? 'Map the current process and systems, confirm integration and licensing requirements, then assess a scoped improvement with a consultant.'
                            : 'Confirm the desired business outcome and available scope with a consultant before recommending a solution.',
    };
    if (requirements.length > 0) {
        details.requirements = requirements;
    }
    if (facts.industry) {
        details.businessType = facts.industry;
    }
    if (facts.businessName) {
        details.businessName = facts.businessName;
    }
    if (facts.objective) {
        details.objectives = [facts.objective];
    }
    if (service === 'Website development' &&
        facts.websiteStatus &&
        /\b(?:existing|current|outdated|replac|updat|chang)\w*\b/i.test(facts.websiteStatus)) {
        details.currentChallenges = [facts.websiteStatus];
    }
    if (service === 'Technology consulting' && facts.objective) {
        details.currentChallenges = [facts.objective];
    }
    if (facts.timeline) {
        details.targetTimeline = normalizeTimeline(facts.timeline);
    }

    const additionalServiceRecommendations = getAdditionalServiceRequirements(service, answers, messages);
    if (additionalServiceRecommendations.length > 0) {
        details.additionalServiceRecommendations = additionalServiceRecommendations;
    }

    const adviceWasRequested = safeMessages.some(message =>
        message.role === 'user' && isAdviceRequest(message.content));
    const acceptedRecommendationIds = new Set(discoveryState?.acceptedRecommendationIds ?? []);
    const unacceptedRecommendations = recommendationLabelsFor(
        (discoveryState?.recommendedRecommendationIds ?? [])
            .filter(id => !acceptedRecommendationIds.has(id)),
    );
    if (unacceptedRecommendations.length > 0) {
        details.recommendedFeatures = unacceptedRecommendations;
    } else if (service === 'Website development' && adviceWasRequested && facts.industry) {
        details.recommendedFeatures = getIndustryRecommendations(facts.industry, facts.objective ?? '');
    } else if (adviceWasRequested) {
        details.assumptionsAndRecommendations = [
            `Consultant guidance for ${service.toLowerCase()}: ${getServiceAdviceRecommendation(service)}.`,
        ];
    }

    const skippedQuestions = discoveryFlows[service]
        .filter((_question, index) => isOptionalSkip(answers[index]))
        .slice(0, 8);
    if (service === 'Website development' &&
        /\bbudget.{0,40}(?:prefer not|rather not|not sure|skip)|(?:prefer not|rather not|not sure|skip).{0,40}\bbudget\b/i.test(safeMessages.map(message => message.content).join(' '))) {
        skippedQuestions.push('Optional project budget range (declined; no response required).');
    }
    if (skippedQuestions.length > 0) {
        details.outstandingQuestions = skippedQuestions;
    }

    const websiteScope = `${facts.objective ?? ''} ${facts.features ?? ''} ${getOnlineSalesAnswer(messages, discoveryState)}`;
    if (service === 'Website development' && facts.objective &&
        (facts.features || facts.salesModel)) {
        const pageCount = facts.features?.match(/\b(one|1|single|two|2|three|3|four|4|five|5|six|6|seven|7|eight|8)\b/i)?.[0]?.toLowerCase();
        const directEcommerce = /\b(?:direct online (?:purchas(?:e|ing)|orders?)|e[- ]?commerce|online checkout)\b/i.test(websiteScope);
        const functionalityKnown = /\b(?:form|gallery|catalog(?:ue)?|contact|whatsapp|booking|checkout|lead capture)\b/i.test(websiteScope);
        if (directEcommerce) {
            details.assumptionsAndRecommendations = [
                'Direct online purchasing needs consultant scoping; the published website packages do not specify e-commerce pricing or functionality.',
            ];
            details.outstandingQuestions = [
                ...(details.outstandingQuestions ?? []),
                'Confirm direct online purchasing scope and pricing with a consultant.',
            ].slice(0, 8);
        } else if (pageCount && functionalityKnown && /^(one|1|single)$/.test(pageCount)) {
            details.recommendedPackage = 'Starter One-Page Site — R1,500';
            details.recommendedPackageReason = 'A one-page scope with a stated objective is the closest fit; confirm required features before quotation.';
        } else if (pageCount && functionalityKnown && /^(two|2|three|3|four|4|five|5)$/.test(pageCount)) {
            details.recommendedPackage = 'Standard Business Site — R2,500';
            details.recommendedPackageReason = 'The stated page count is within the published five-page limit; confirm any custom features before quotation.';
        } else if (pageCount && functionalityKnown && /^(six|6|seven|7|eight|8)$/.test(pageCount)) {
            details.recommendedPackage = 'Growth & AI-Ready Site — R4,200';
            details.recommendedPackageReason = 'The stated page count is within the published eight-page limit; confirm functionality and the priority-care scope before quotation.';
        } else {
            details.assumptionsAndRecommendations = [
                'A package choice is conditional on confirming page count and the main customer journey; no package is selected yet.',
            ];
            details.outstandingQuestions = [
                ...(details.outstandingQuestions ?? []),
                ...(!pageCount ? ['Confirm the required page count.'] : []),
                ...(!functionalityKnown ? ['Confirm the main customer journey and required functionality.'] : []),
            ].slice(0, 8);
        }
    }
    if (service === 'Website development' && !details.recommendedPackage) {
        const preliminaryPackage = getPreliminaryWebsitePackage(intelligence);
        if (preliminaryPackage) {
            details.recommendedPackage = preliminaryPackage.packageName;
            details.recommendedPackageReason = preliminaryPackage.reason;
            details.outstandingQuestions = [
                ...(details.outstandingQuestions ?? []),
                ...preliminaryPackage.outstandingQuestions,
            ].slice(0, 8);
        }
    }
    if (discoveryState?.omittedFields.length) {
        details.outstandingQuestions = [
            ...(details.outstandingQuestions ?? []),
            ...discoveryState.omittedFields.map(confirmationQuestionForField),
        ].slice(0, 8);
    }

    for (const field of ['requirements', 'recommendedFeatures', 'additionalServiceRecommendations', 'outstandingQuestions', 'assumptionsAndRecommendations']) {
        if (Array.isArray(details[field])) {
            details[field] = [...new Set(details[field])]
                .filter(value => typeof value === 'string' && value.trim().length > 0)
                .slice(0, field === 'requirements' ? 12 : field === 'outstandingQuestions' ? 8 : 5);
        }
    }

    if (contactValues[0]) {
        details.clientName = contactValues[0];
    }
    if (contactValues[1]) {
        details.contactInfo = contactValues[1];
    }

    const generalFields = Object.entries(details)
        .filter(([field]) => field !== 'clientName' && field !== 'contactInfo')
        .flatMap(([, value]) =>
            typeof value === 'string' ? [value] : Array.isArray(value) ? value : []);
    if (generalFields.some(value => containsSensitiveCredential(value) || containsPersonalContactInfo(value)) ||
        containsSensitiveCredential(JSON.stringify(details))) {
        throw new Error('Generated mock summary failed privacy validation.');
    }

    const summary = [
        'ReliaServe client enquiry',
        `Lead readiness (consultant): ${details.leadReadiness}`,
        'Confirmed customer information:',
        ...(details.businessType ? [`- Industry/business type: ${details.businessType}`] : []),
        ...(details.businessName ? [`- Business name: ${details.businessName}`] : []),
        `- Requested service: ${details.requestedService}`,
        ...(details.objectives ? ['Customer-stated objectives:', ...details.objectives.map(value => `- ${value}`)] : []),
        ...(details.currentChallenges ? ['Customer-stated challenges:', ...details.currentChallenges.map(value => `- ${value}`)] : []),
        ...(details.requirements?.length ? ['Confirmed requirements:', ...details.requirements.map(value => `- ${value}`)] : []),
        ...(details.targetTimeline ? [`Target timeline: ${details.targetTimeline}`] : []),
        ...(details.recommendedPackage ? [`Recommended website package and published price: ${details.recommendedPackage}`] : []),
        ...(details.recommendedPackage
            ? ['Payment terms: 50% deposit to begin work; remaining balance before launch.']
            : []),
        ...(details.recommendedPackageReason ? [`Package fit: ${details.recommendedPackageReason}`] : []),
        ...(details.recommendedFeatures?.length
            ? ['Recommended website features (not confirmed requirements):', ...details.recommendedFeatures.map(value => `- ${value}`)]
            : []),
        ...(details.additionalServiceRequirements?.length
            ? ['Customer-stated additional service requirements:', ...details.additionalServiceRequirements.map(value => `- ${value}`)]
            : []),
        ...(details.additionalServiceRecommendations?.length
            ? ['Additional service recommendations (not confirmed requirements):', ...details.additionalServiceRecommendations.map(value => `- ${value}`)]
            : []),
        ...(details.outstandingQuestions
            ? ['Outstanding questions (confirm with customer):', ...details.outstandingQuestions.map(value => `- ${value}`)]
            : []),
        ...(details.assumptionsAndRecommendations
            ? ['Assumptions/recommendations (not customer-confirmed):', ...details.assumptionsAndRecommendations.map(value => `- ${value}`)]
            : []),
        `Consultant next steps: ${details.recommendedNextSteps}`,
        ...(details.clientName ? [`Name: ${details.clientName}`] : []),
        ...(details.contactInfo ? [`Preferred contact: ${details.contactInfo}`] : []),
    ].join('\n');

    return {
        details,
        summary,
        whatsappUrl: `https://wa.me/27639119193?text=${encodeURIComponent(summary)}`,
    };
}

function getDirectAnswer(message) {
    if (!directQuestionPattern.test(message)) {
        return null;
    }
    if (/\b(price|pricing|cost|deposit|packages?)\b/i.test(message)) {
        return 'The published website packages are Starter One-Page Site at R1,500, Standard Business Site at R2,500, and Growth & AI-Ready Site at R4,200. A 50% deposit starts work, with the balance due before launch. Domain renewals and third-party hosting are separate provider costs; other service prices need consultant confirmation.';
    }
    if (/\b(how long|turnaround)\b/i.test(message)) {
        return 'The published website FAQ says a Starter site often takes 5 to 7 working days and larger sites usually take 1 to 3 weeks, depending on content, feedback and agreed scope.';
    }
    if (/\b(care plan|monthly fee)\b/i.test(message)) {
        return 'The Growth package lists a priority care option, but no care-plan price is published. A consultant can confirm available scope and pricing.';
    }
    return null;
}

function makeMockReply(messages, state) {
    const latestMessage = messages[messages.length - 1].content;
    if (isConsentWithdrawal(latestMessage)) {
        Object.assign(state, advanceConsentState(state, latestMessage).state);
        return {
            text: 'Understood. I cleared the previous enquiry and contact details from this chat. No WhatsApp message was sent.',
            clearConversation: true,
        };
    }

    if (state.leadBriefCreated && isUpdatedSummaryRequest(latestMessage)) {
        state.summaryConsent = false;
        state.contactConsent = false;
        state.leadBriefCreated = false;
        state.pendingConsent = 'summary';
        return {
            text: `${summaryPermissionPrompt} I will not request contact details unless you approve. This is a new summary approval request.`,
            consentPrompt: 'summary',
        };
    }

    const directAnswer = getDirectAnswer(latestMessage);
    if (directAnswer) {
        return {
            text: directAnswer,
            ...(state.pendingConsent ? { consentPrompt: state.pendingConsent } : {}),
        };
    }

    if (state.pendingConsent) {
        if (state.pendingConsent === 'summary' &&
            /^no backups?(?: currently)?[.!]?$/i.test(latestMessage) &&
            /\b(?:cybersecurity|cyber security|phishing|suspicious emails)\b/i.test(messages.filter(message => message.role === 'user').map(message => message.content).join(' '))) {
            return {
                text: `Thanks, I have captured the cybersecurity information you chose to share. ${summaryPermissionPrompt} I will not request contact details unless you approve.`,
                consentPrompt: 'summary',
            };
        }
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
            const { service } = findService(messages, state.discovery);
            const answers = getDiscoveryAnswers(service, messages, state.discovery);
            state.leadBriefCreated = true;
            return {
                text: 'Your summary is ready to review. It does not include contact details.',
                leadBrief: makeLeadBrief(service, answers, [], messages, state.discovery),
            };
        }

        state.contactConsent = true;
        return { text: 'Optional: what name would you like included?' };
    }

    if (state.summaryConsent && state.contactConsent && !state.leadBriefCreated) {
        const contactPromptIndex = messages.findLastIndex(message =>
            message.role === 'assistant' && message.content.includes('Optional: what name would you like included?'));
        const contactValues = (contactPromptIndex >= 0 ? messages.slice(contactPromptIndex + 1) : [])
            .filter(message => message.role === 'user')
            .map(message => message.content);
        if (contactValues.length === 0) {
            return { text: 'Optional: what name would you like included?' };
        }
        if (contactValues.length === 1 && !isOptionalSkip(contactValues[0])) {
            return { text: 'Optional: what is your preferred contact method, such as a phone number or email address?' };
        }

        const { service } = findService(messages, state.discovery);
        const answers = getDiscoveryAnswers(service, messages, state.discovery);
        const providedContactValues = contactValues.filter(value => !isOptionalSkip(value));
        state.leadBriefCreated = true;
        return {
            text: 'Your summary is ready to review with only the contact details you chose to provide.',
            leadBrief: makeLeadBrief(service, answers, providedContactValues, messages, state.discovery),
        };
    }

    if (state.summaryConsent && !state.leadBriefCreated) {
        const { service } = findService(messages, state.discovery);
        const answers = getDiscoveryAnswers(service, messages, state.discovery);
        state.leadBriefCreated = true;
        return {
            text: 'Your summary is ready to review. It does not include contact details.',
            leadBrief: makeLeadBrief(service, answers, [], messages, state.discovery),
        };
    }

    const userMessages = messages.filter(message => message.role === 'user').map(message => message.content);
    if (/\bbackup\b/i.test(latestMessage) &&
        (state.discovery?.requestedService === 'Managed IT support' ||
            /\b(?:it support|wi[- ]?fi|computer.*slow)\b/i.test(userMessages.join(' ')))) {
        return {
            text: `I suggest including backup readiness in the same support scope. Slow computers and network interruptions can affect work, so a consultant should clarify impact and assess endpoint, network, backup and recovery needs together. This is guidance, not a confirmed support plan. Would you like help with support scope or incident priority first?`,
        };
    }
    const { service } = findService(messages, state.discovery);
    const answers = getDiscoveryAnswers(service, messages, state.discovery);
    const flow = discoveryFlows[service];
    const joinedMessages = userMessages.join(' ').toLowerCase();
    const priorAssistantMessages = messages.filter(message => message.role === 'assistant').map(message => message.content);
    if (/^no backups?(?: currently)?[.!]?$/i.test(latestMessage) &&
        /\b(?:cybersecurity|cyber security|phishing|suspicious emails)\b/i.test(joinedMessages) &&
        !handoverRequestPattern.test(latestMessage)) {
        state.pendingConsent = 'summary';
        return {
            text: `Thanks, I have captured the cybersecurity information you chose to share. ${summaryPermissionPrompt} I will not request contact details unless you approve.`,
            consentPrompt: 'summary',
        };
    }
    if (hasUrgentSignal(joinedMessages) &&
        !priorAssistantMessages.some(message => urgentPromptPattern.test(message))) {
        return {
            text: service === 'Cybersecurity'
                ? 'Is a security incident happening right now, and which systems appear affected?'
                : 'Which systems are affected, and is anyone currently unable to work?',
        };
    }

    if (service === 'Managed IT support') {
        if (/\bbackup\b/i.test(latestMessage)) {
            return {
                text: `I suggest including backup readiness in the same support scope. Slow computers and network interruptions can affect work, so a consultant should clarify impact and assess endpoint, network, backup and recovery needs together. This is guidance, not a confirmed support plan. Would you like help with support scope or incident priority first?`,
            };
        }
    }

    const userRequestedHandover = handoverRequestPattern.test(latestMessage);
    const intelligenceReply = createDeterministicIntelligenceReply(
        discoverySafeMessages(messages),
        flow,
        state.discovery,
    );
    if (intelligenceReply && !userRequestedHandover) {
        return { text: intelligenceReply };
    }
    if (ambiguousNoPattern.test(latestMessage)) {
        const nextQuestionIndex = getNextQuestionIndex(answers, flow);
        const question = flow[nextQuestionIndex];
        return {
            text: question
                ? `I may have read "N0" as a typo. Please answer the question again: "${question}"`
                : 'I may have read "N0" as a typo. Please clarify what you meant.',
        };
    }
    if (service === 'Cybersecurity' &&
        /phishing|suspicious emails|security concern/i.test(latestMessage) &&
        !priorAssistantMessages.some(message =>
            /security concern|incident active or suspected/i.test(message))) {
        return {
            text: 'What security concern would you most like to address, and is any incident active or suspected?',
        };
    }
    const knownOnlineSalesIntent = service === 'Website development' &&
        onlineSalesIntentPattern.test(`${answers.join(' ')} ${getOnlineSalesAnswer(messages, state.discovery)}`);
    const onlineSalesQuestionAsked = priorAssistantMessages.some(message =>
        message.includes(onlineSalesQuestion));
    if (knownOnlineSalesIntent && !userRequestedHandover && !onlineSalesQuestionAsked &&
        !isOnlineSalesModelKnown(`${answers.join(' ')} ${getOnlineSalesAnswer(messages, state.discovery)}`) && answers[0] && answers[1]) {
        return { text: onlineSalesQuestion };
    }
    const nextQuestionIndex = getNextQuestionIndex(answers, flow);
    if (nextQuestionIndex >= 0 && !userRequestedHandover) {
        const nextQuestion = flow[nextQuestionIndex];
        if (service === 'Website development' && nextQuestionIndex === 1) {
            const industry = answers[0] && !isOptionalSkip(answers[0]) ? `Thanks for sharing that your business is in ${answers[0]}. ` : '';
            return { text: `${industry}${nextQuestion}` };
        }
        return { text: nextQuestion };
    }

    if (service === 'Managed IT support' && !userRequestedHandover) {
        const managedIntelligence = analyzeConversation(discoverySafeMessages(messages), flow, state.discovery);
        if (!managedIntelligence.facts.supportPreference) {
            return {
                text: 'Would remote support, on-site support, or a mix of both suit your business? Please also clarify whether the issue affects work or has an urgent deadline.',
            };
        }
    }

    if (service === 'Cybersecurity' ||
        /\b(?:cybersecurity|cyber security|phishing|suspicious emails)\b/i.test(joinedMessages)) {
        const cyberIntelligence = analyzeConversation(discoverySafeMessages(messages), flow, state.discovery);
        const cyberFactCount = [
            cyberIntelligence.facts.securityConcern,
            cyberIntelligence.facts.protections,
            cyberIntelligence.facts.securityPractices,
            cyberIntelligence.facts.backup,
        ].filter(Boolean).length;
        if (cyberFactCount >= 3) {
            state.pendingConsent = 'summary';
            return {
                text: `Thanks, I have captured the cybersecurity information you chose to share. ${summaryPermissionPrompt} I will not request contact details unless you approve.`,
                consentPrompt: 'summary',
            };
        }
    }

    state.pendingConsent = 'summary';
    return {
        text: `Thanks, I have captured the information you chose to share about ${service.toLowerCase()}. Any unknown or skipped details can be confirmed later. A consultant should confirm scope before recommending a solution. ${summaryPermissionPrompt} I will not request contact details unless you approve.`,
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
        ? verifySecureConversationToken(
            payload.conversationToken,
            payload.messages.slice(0, -1),
            localSigningSecret,
        )
        : hasValidInitialHistory(payload.messages)
            ? createSecureInitialConversationState()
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
    state.discovery = updateDiscoveryState(
        state.discovery ?? createEmptyDiscoveryState(),
        discoverySafeMessages(messages),
    );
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
    state.discovery = recordPresentedRecommendations(state.discovery, responseText);
    const conversationToken = signConversationToken(
        state,
        committedHistory,
        localSigningSecret,
    );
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
