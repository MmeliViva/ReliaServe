import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    analyzeConversation,
    assessAnswer,
    classifyLeadReadiness,
    createDeterministicIntelligenceReply,
    isAdviceRequest,
    isValidWebsitePackageRecommendation,
    selectDiscoveryQuestion,
    websiteRecommendations,
} from '../../api/chat-intelligence.ts';

const industryQuestion = 'What industry is your business in?';
const onlineSalesQuestion =
    'For online sales, do you need a product catalogue with quote requests, direct online purchasing, online bookings, or lead generation?';

test('advice intent recognizes natural variants but not a stated recommendation', () => {
    for (const phrase of [
        'Suggest',
        'Advice please',
        'Advice and suggest',
        'Advise and suggest',
        'Make suggestion and advice',
        'Can you recommend something?',
        'Help me choose',
        'What would you suggest?',
        'What would you recommend?',
        "I don't know what I need",
        "I don't know",
        'Please recommand',
        'What is the best solution for my business?',
        'How can I improve my business?',
        'What should I do next?',
    ]) {
        assert.equal(isAdviceRequest(phrase), true, phrase);
    }
    assert.equal(isAdviceRequest('I recommend a product gallery.'), false);
});

test('answer validation retains cross-question objectives and rejects ambiguous sales answers', () => {
    const industryMessages = [
        { role: 'assistant', content: industryQuestion },
        { role: 'user', content: 'I want a professional website that can sell online' },
    ];
    const industryAnalysis = analyzeConversation(industryMessages);
    assert.equal(industryAnalysis.facts.industry, undefined);
    assert.equal(industryAnalysis.facts.objective, 'I want a professional website that can sell online');
    assert.equal(industryAnalysis.lastAssessment?.status, 'mismatch');

    const salesAnalysis = analyzeConversation([
        ...industryMessages,
        { role: 'assistant', content: onlineSalesQuestion },
        { role: 'user', content: 'yes' },
    ]);
    assert.equal(salesAnalysis.facts.salesModel, undefined);
    assert.equal(salesAnalysis.lastAssessment?.status, 'ambiguous');

    const explicitModel = analyzeConversation([
        {
            role: 'assistant',
            content: 'A catalogue shows products and collects quote requests; e-commerce allows direct online purchasing; bookings let customers request appointments; lead generation focuses on enquiries. Which option best fits your needs?',
        },
        { role: 'user', content: 'A catalogue with quote requests, not direct purchases.' },
    ]);
    assert.equal(explicitModel.facts.salesModel, 'A catalogue with quote requests, not direct purchases.');
});

test('explicit customer corrections replace the prior industry without inventing an objective', () => {
    const messages = [
        { role: 'assistant', content: 'What industry is your business in?' },
        { role: 'user', content: 'Retail clothing; business name is Cape Apparel' },
        { role: 'assistant', content: 'What should the website help your business achieve?' },
        { role: 'user', content: 'Actually, our industry is accounting services.' },
    ];
    const intelligence = analyzeConversation(messages, [
        'What industry is your business in?',
        'What should the website help your business achieve?',
    ]);
    assert.equal(intelligence.facts.industry, 'accounting services');
    assert.equal(intelligence.facts.businessName, 'Cape Apparel');
    assert.equal(intelligence.facts.objective, undefined);
    assert.equal(intelligence.answersByQuestion[0], 'accounting services');
    assert.equal(intelligence.answersByQuestion[1], '');
});

test('deterministic replies clarify before advancing and provide tailored suggestions', () => {
    const objectiveMismatch = createDeterministicIntelligenceReply([
        { role: 'assistant', content: industryQuestion },
        { role: 'user', content: 'I want a professional website that can sell online' },
    ]);
    assert.match(objectiveMismatch ?? '', /industry unconfirmed/i);
    assert.match(objectiveMismatch ?? '', /what industry/i);

    const ambiguousSalesModel = createDeterministicIntelligenceReply([
        { role: 'assistant', content: onlineSalesQuestion },
        { role: 'user', content: 'Yes' },
    ]);
    assert.match(ambiguousSalesModel ?? '', /catalogue shows products.*e-commerce allows direct online purchasing/i);
    assert.match(ambiguousSalesModel ?? '', /which option best fits/i);

    const retailAdvice = createDeterministicIntelligenceReply([
        { role: 'assistant', content: 'What industry is your business in?' },
        { role: 'user', content: 'Retail clothing' },
        { role: 'assistant', content: 'What pages and features would you like on the website?' },
        { role: 'user', content: 'Advice and suggest' },
    ], [
        'What industry is your business in?',
        'What should the website help your business achieve?',
        'Do you currently have a website?',
        'What pages and features would you like on the website?',
    ]);
    assert.match(retailAdvice ?? '', /Product categories and clear product information/);
    assert.match(retailAdvice ?? '', /not confirmed requirements/);
    assert.match(retailAdvice ?? '', /Which of these suggestions would you like to include/);
    assert.equal((retailAdvice?.match(/\?/g) ?? []).length, 1);

    const urgentAdvice = createDeterministicIntelligenceReply([
        { role: 'assistant', content: 'What industry is the business in?' },
        { role: 'user', content: 'Our production server is down and staff cannot work.' },
        { role: 'assistant', content: 'Which systems are affected, and is anyone currently unable to work?' },
        { role: 'user', content: 'Advice and suggest' },
    ]);
    assert.match(urgentAdvice ?? '', /prioritize the reported disruption/i);
    assert.match(urgentAdvice ?? '', /which systems are affected/i);
});

test('managed IT and cybersecurity opening facts are extracted into separate fields', () => {
    const managed = analyzeConversation([
        { role: 'assistant', content: 'Welcome to ReliaServe!' },
        {
            role: 'user',
            content: 'We run a small accounting firm with 15 office computers. Some computers are very slow, and our Wi-Fi keeps disconnecting. We need professional IT support.',
        },
        { role: 'assistant', content: 'Which operating systems do you use?' },
        { role: 'user', content: 'All 15 computers run Windows 11' },
        { role: 'user', content: 'We use Microsoft 365 and accounting software' },
        { role: 'user', content: 'The problems started about two weeks ago' },
        { role: 'user', content: 'Employees are struggling to complete their work on time' },
        { role: 'user', content: 'We do not have a dedicated IT technician' },
        { role: 'user', content: 'We do not have a formal backup solution' },
    ]);
    assert.match(managed.facts.industry ?? '', /accounting/i);
    assert.match(managed.facts.businessSize ?? '', /15/);
    assert.equal(managed.facts.infrastructure, 'Windows 11');
    assert.match(managed.facts.businessApplications ?? '', /Microsoft 365.*accounting software/i);
    assert.match(managed.facts.problemDuration ?? '', /2 weeks|two weeks/i);
    assert.match(managed.facts.businessImpact ?? '', /complete.*work.*time/i);
    assert.match(managed.facts.existingITSupport ?? '', /No dedicated IT technician/i);
    assert.match(managed.facts.backup ?? '', /No formal backup solution/i);
});

test('cybersecurity advice and paper records do not overwrite unrelated facts', () => {
    const analysis = analyzeConversation([
        { role: 'assistant', content: 'What industry is the business in?' },
        {
            role: 'user',
            content: 'We run a logistics company with 25 employees. Suspicious emails concern us and we need cybersecurity assistance.',
        },
        { role: 'assistant', content: 'Which protections are in place?' },
        { role: 'user', content: 'Please recommand for a well secured company. I have basic security to all my devices' },
        { role: 'user', content: 'Traditionally on papers' },
    ]);
    assert.equal(isAdviceRequest('Please recommand for a well secured company'), true);
    assert.match(analysis.facts.industry ?? '', /logistics/i);
    assert.match(analysis.facts.protections ?? '', /basic security/i);
    assert.match(analysis.facts.backup ?? '', /digital backup status is unconfirmed/i);
    assert.equal(analysis.requestsAdvice, true);
});

test('backup and technology scenarios extract facts and provide scoped advice', () => {
    const backup = analyzeConversation([
        { role: 'assistant', content: 'What industry is the business in?' },
        {
            role: 'user',
            content: 'We run a construction company with 12 employees and eight office computers. We recently lost important files when a computer stopped working. We occasionally copy files onto an external hard drive. What backup solution would you recommend?',
        },
    ]);
    assert.match(backup.facts.industry ?? '', /construction/i);
    assert.match(backup.facts.businessSize ?? '', /12|eight/i);
    assert.match(backup.facts.backup ?? '', /external hard drive/i);
    assert.match(backup.facts.previousDataLoss ?? '', /lost|computer stopped/i);
    assert.equal(backup.requestsAdvice, true);

    const technology = analyzeConversation([
        { role: 'assistant', content: 'What industry or business area is this project for?' },
        {
            role: 'user',
            content: 'We run a wholesale distribution company. Our employees manually capture customer orders into spreadsheets, which causes delays and mistakes. What technology improvements would you recommend?',
        },
    ]);
    assert.match(technology.facts.industry ?? '', /wholesale distribution/i);
    assert.match(technology.facts.processImprovement ?? '', /manual|spreadsheets|delays|mistakes/i);
    assert.match(technology.facts.technologyRequirements ?? '', /customer orders|spreadsheets/i);
    assert.equal(technology.requestsAdvice, true);
});

test('recommendations and package validation stay industry-aware and within published scope', () => {
    assert.ok(websiteRecommendations('Aluminium windows manufacturer', 'Get quote enquiries')
        .some(value => /previous installations/i.test(value)));
    assert.ok(websiteRecommendations('Retail clothing', 'Sell online')
        .some(value => /online checkout/i.test(value)));
    assert.equal(isValidWebsitePackageRecommendation(
        'Standard Business Site — R2,500',
        'Generate enquiries',
        ['Five pages and a quotation form'],
    ), true);
    assert.equal(isValidWebsitePackageRecommendation(
        'Standard Business Site — R2,500',
        'Direct online purchasing with checkout',
        ['Five pages'],
    ), false);
    assert.equal(isValidWebsitePackageRecommendation(
        'Unpublished E-commerce package — R9,999',
        'Sell online',
        ['Online store'],
    ), false);
});

test('readiness and question selection use confirmed facts only within the retained history window', () => {
    const incompleteMessages = [
        { role: 'assistant', content: industryQuestion },
        { role: 'user', content: 'I want a professional website that can sell online' },
        { role: 'assistant', content: onlineSalesQuestion },
        { role: 'user', content: 'yes' },
        { role: 'assistant', content: 'What pages and features would you like on the website?' },
        { role: 'user', content: 'Advice and suggest' },
    ];
    const intelligence = analyzeConversation(incompleteMessages);
    assert.equal(classifyLeadReadiness(incompleteMessages, intelligence), 'Exploring options');
    assert.equal(selectDiscoveryQuestion(['Industry?', 'Features?'], ['Retail', '']), 'Features?');

    const historyWithExpiredIndustry = [
        { role: 'assistant', content: industryQuestion },
        { role: 'user', content: 'Retail clothing' },
        ...Array.from({ length: 24 }, (_value, index) => ({
            role: index % 2 === 0 ? 'assistant' : 'user',
            content: `Later conversation turn ${index}`,
        })),
    ];
    assert.equal(analyzeConversation(historyWithExpiredIndustry).facts.industry, undefined);
});
