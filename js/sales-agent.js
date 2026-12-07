(function () {
    'use strict';

    var storageKey = 'reliaserve-sales-agent-v1';
    var greeting = "Welcome to ReliaServe! I'm your digital IT consultant. How can we help your business today?";
    var quickOptions = [
        'Website development',
        'Managed IT support',
        'Cybersecurity',
        'Backup and recovery',
        'Technology consulting',
        'General enquiry'
    ];
    var credentialAssignmentPattern = /\b(?:password|passwd|passphrase|api[\s_-]?key|client[\s_-]?secret|secret(?:[\s_-]?key)?|access[\s_-]?token|refresh[\s_-]?token|private[\s_-]?key|authorization|credential)\b\s*[:=]\s*(?:"([^"\r\n]{3,})"|'([^'\r\n]{3,})'|([^\s,;]{3,}))/gi;
    var strongCredentialPatterns = [
        /\bAIza[0-9a-z_-]{30,}\b/i,
        /\bAKIA[0-9A-Z]{16}\b/,
        /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/,
        /\b(?:sk-[A-Za-z0-9_-]{20,}|hf_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{16,})\b/i,
        /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
        /-----BEGIN [A-Z ]*PRIVATE KEY-----/i
    ];
    var bearerTokenPattern = /\bbearer\s+([a-z0-9._~+/-]{12,})/gi;
    var placeholderCredentialValues = /^(?:<[^>]+>|\[redacted\]|redacted|removed|not[- ]?real|placeholder|example(?:[-_ ]?only)?|sample(?:[-_ ]?only)?|your(?:[-_ ][a-z0-9]+)*|x{3,}|[•*]{3,})$/i;
    var credentialProcessWords = /^(?:ask|bearer|change|credential|credentials|keep|manage|never|please|protect|redact|remove|reset|rotate|secure|store|token|tokens|update|use|value|should|must|do|not)$/i;
    var emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
    var phonePattern = /(?:^|[^\w])(\+?\d[\d\s().-]{7,}\d)(?!\w)/g;
    var requestTimeoutMs = 30000;
    var state = {
        messages: [],
        conversationToken: null,
        consentPrompt: null,
        contactPermissionGranted: false,
        leadBrief: null
    };
    var activeRequest = null;
    var conversationVersion = 0;
    var quickOptionsElement = null;
    var consentOptionsElement = null;
    var leadBriefElement = null;

    try {
        var savedState = sessionStorage.getItem(storageKey);
        if (savedState) {
            var parsedState = JSON.parse(savedState);
            if (parsedState && Array.isArray(parsedState.messages)) {
                state.messages = parsedState.messages.filter(function (message) {
                    return message &&
                        (message.role === 'user' || message.role === 'assistant') &&
                        typeof message.content === 'string' &&
                        message.content.trim().length > 0 &&
                        message.content.length <= 3000;
                }).slice(-24);
                state.conversationToken = typeof parsedState.conversationToken === 'string' &&
                    parsedState.conversationToken.length <= 2048
                    ? parsedState.conversationToken
                    : null;
                state.consentPrompt = parsedState.consentPrompt === 'summary' || parsedState.consentPrompt === 'contact'
                    ? parsedState.consentPrompt
                    : null;
                state.contactPermissionGranted = parsedState.contactPermissionGranted === true;
                if (parsedState.leadBrief &&
                    typeof parsedState.leadBrief.summary === 'string' &&
                    parsedState.leadBrief.summary.length <= 4000 &&
                    typeof parsedState.leadBrief.whatsappUrl === 'string') {
                    state.leadBrief = {
                        summary: parsedState.leadBrief.summary,
                        whatsappUrl: parsedState.leadBrief.whatsappUrl
                    };
                }
            }
        }
    } catch (error) {
        console.warn('Sales agent session history could not be restored.', error);
    }
    if (!state.conversationToken &&
        !(state.messages.length === 1 &&
            state.messages[0].role === 'assistant' &&
            state.messages[0].content === greeting)) {
        state.messages = [];
        state.consentPrompt = null;
        state.contactPermissionGranted = false;
        state.leadBrief = null;
    }

    var root = document.createElement('div');
    root.className = 'sales-agent';
    root.innerHTML = [
        '<button class="sales-agent-toggle" type="button" aria-expanded="false" aria-controls="salesAgentPanel">',
        '  <span class="sales-agent-toggle-icon" aria-hidden="true"><i class="fa-solid fa-message"></i></span>',
        '  <span>Ask ReliaServe</span>',
        '</button>',
        '<section class="sales-agent-panel" id="salesAgentPanel" aria-label="ReliaServe sales assistant" hidden>',
        '  <header class="sales-agent-header">',
        '    <span class="sales-agent-avatar" aria-hidden="true"><i class="fa-solid fa-sparkles"></i></span>',
        '    <span class="sales-agent-heading"><strong>ReliaServe Assistant</strong><small>Digital IT Consultant</small></span>',
        '    <button class="sales-agent-new" type="button"><i class="fa-solid fa-rotate-right" aria-hidden="true"></i> New conversation</button>',
        '    <button class="sales-agent-close" type="button" aria-label="Close chat"><i class="fa-solid fa-xmark"></i></button>',
        '  </header>',
        '  <div class="sales-agent-messages" role="log" aria-live="polite" aria-relevant="additions text"></div>',
        '  <p class="sales-agent-status" role="status" aria-live="polite"></p>',
        '  <form class="sales-agent-form">',
        '    <label class="sales-agent-sr-only" for="salesAgentInput">Your message</label>',
        '    <input id="salesAgentInput" name="message" maxlength="1600" placeholder="Type your message..." autocomplete="off" required>',
        '    <button type="submit" aria-label="Send message"><i class="fa-solid fa-arrow-up"></i></button>',
        '  </form>',
        '  <p class="sales-agent-disclaimer">Please don’t share passwords, API keys or confidential information.</p>',
        '</section>'
    ].join('');
    document.body.appendChild(root);

    var toggle = root.querySelector('.sales-agent-toggle');
    var panel = root.querySelector('.sales-agent-panel');
    var closeButton = root.querySelector('.sales-agent-close');
    var newConversationButton = root.querySelector('.sales-agent-new');
    var messagesElement = root.querySelector('.sales-agent-messages');
    var form = root.querySelector('.sales-agent-form');
    var input = root.querySelector('#salesAgentInput');
    var sendButton = form.querySelector('button');
    var status = root.querySelector('.sales-agent-status');
    var chatApiUrl = window.location.hostname.toLowerCase() === 'ireliaserve.co.za'
        ? 'https://www.ireliaserve.co.za/api/chat'
        : '/api/chat';

    function saveState() {
        try {
            sessionStorage.setItem(storageKey, JSON.stringify({
                messages: state.messages,
                conversationToken: state.conversationToken,
                consentPrompt: state.consentPrompt,
                contactPermissionGranted: state.contactPermissionGranted,
                leadBrief: state.leadBrief
            }));
        } catch (error) {
            console.warn('Sales agent conversation could not be saved for this session.', error);
        }
    }

    function containsSensitiveCredential(value) {
        if (strongCredentialPatterns.some(function (pattern) {
            return pattern.test(value);
        })) {
            return true;
        }

        for (var bearer of value.matchAll(bearerTokenPattern)) {
            var token = bearer[1] || '';
            if (!placeholderCredentialValues.test(token) &&
                !credentialProcessWords.test(token)) {
                return true;
            }
        }

        var matches = value.matchAll(credentialAssignmentPattern);
        for (var match of matches) {
            var credentialValue = match[1] || match[2] || match[3] || '';
            if (!placeholderCredentialValues.test(credentialValue) &&
                !credentialProcessWords.test(credentialValue)) {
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
        var candidates = value.matchAll(phonePattern);
        for (var candidate of candidates) {
            var digitCount = (candidate[1] || '').replace(/\D/g, '').length;
            if (digitCount >= 9 && digitCount <= 15) {
                return true;
            }
        }
        return false;
    }

    function renderMessage(role, text) {
        var message = document.createElement('div');
        message.className = 'sales-agent-message sales-agent-message-' + role;
        message.textContent = text;
        messagesElement.appendChild(message);
        messagesElement.scrollTop = messagesElement.scrollHeight;
        return message;
    }

    function renderQuickOptions() {
        var group = document.createElement('div');
        group.className = 'sales-agent-quick-options';
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', 'Choose an enquiry type');

        quickOptions.forEach(function (option) {
            var button = document.createElement('button');
            button.className = 'sales-agent-quick-option';
            button.type = 'button';
            button.textContent = option;
            button.addEventListener('click', function () {
                if (sendButton.disabled) {
                    return;
                }
                input.value = option;
                form.requestSubmit();
            });
            group.appendChild(button);
        });

        messagesElement.appendChild(group);
        messagesElement.scrollTop = messagesElement.scrollHeight;
        quickOptionsElement = group;
    }

    function appendMessage(role, text) {
        rememberMessage(role, text);
        renderMessage(role, text);
    }

    function rememberMessage(role, text) {
        state.messages.push({ role: role, content: text });
        state.messages = state.messages.slice(-24);
        saveState();
    }

    function renderLoadingIndicator() {
        var loading = document.createElement('div');
        loading.className = 'sales-agent-loading';
        loading.setAttribute('role', 'status');
        loading.setAttribute('aria-label', 'ReliaServe is preparing a reply');

        var label = document.createElement('span');
        label.textContent = 'ReliaServe is replying';
        var dots = document.createElement('span');
        dots.className = 'sales-agent-loading-dots';
        dots.setAttribute('aria-hidden', 'true');
        dots.innerHTML = '<i></i><i></i><i></i>';
        loading.appendChild(label);
        loading.appendChild(dots);
        messagesElement.appendChild(loading);
        messagesElement.scrollTop = messagesElement.scrollHeight;
        return loading;
    }

    function renderLeadBrief(leadBrief) {
        if (!leadBrief || typeof leadBrief.summary !== 'string' || typeof leadBrief.whatsappUrl !== 'string') {
            return;
        }

        var handoffUrl;
        try {
            handoffUrl = new URL(leadBrief.whatsappUrl);
        } catch (error) {
            console.error('Sales agent received an invalid WhatsApp handoff URL.', error);
            return;
        }
        if (handoffUrl.protocol !== 'https:' ||
            handoffUrl.hostname !== 'wa.me' ||
            handoffUrl.pathname !== '/27639119113' ||
            !handoffUrl.searchParams.has('text')) {
            console.error('Sales agent received an untrusted WhatsApp handoff URL.');
            return;
        }

        var brief = document.createElement('div');
        brief.className = 'sales-agent-brief';
        var briefText = document.createElement('p');
        briefText.textContent = leadBrief.summary;
        var handoff = document.createElement('a');
        handoff.className = 'sales-agent-handoff';
        handoff.href = handoffUrl.href;
        handoff.target = '_blank';
        handoff.rel = 'noopener noreferrer';
        handoff.innerHTML = '<i class="fa-brands fa-whatsapp" aria-hidden="true"></i> Review &amp; send on WhatsApp';
        brief.appendChild(briefText);
        brief.appendChild(handoff);
        if (leadBriefElement) {
            leadBriefElement.remove();
        }
        messagesElement.appendChild(brief);
        leadBriefElement = brief;
        messagesElement.scrollTop = messagesElement.scrollHeight;
        state.leadBrief = {
            summary: leadBrief.summary,
            whatsappUrl: handoffUrl.href
        };
        saveState();
    }

    function renderConsentOptions(prompt) {
        if (consentOptionsElement) {
            consentOptionsElement.remove();
            consentOptionsElement = null;
        }
        if (prompt !== 'summary' && prompt !== 'contact') {
            return;
        }

        var options = prompt === 'summary'
            ? [
                ['Yes, please.', 'Yes, prepare summary'],
                ['No, not now.', 'No, not now']
            ]
            : [
                ['Yes, please.', 'Yes, include contact'],
                ['No, do not include contact details.', 'No, continue without']
            ];
        var group = document.createElement('div');
        group.className = 'sales-agent-quick-options sales-agent-consent-options';
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', prompt === 'summary'
            ? 'Choose whether to prepare an enquiry summary'
            : 'Choose whether to include contact details');
        options.forEach(function (option) {
            var button = document.createElement('button');
            button.className = 'sales-agent-quick-option';
            button.type = 'button';
            button.textContent = option[1];
            button.addEventListener('click', function () {
                if (sendButton.disabled) {
                    return;
                }
                input.value = option[0];
                form.requestSubmit();
            });
            group.appendChild(button);
        });
        messagesElement.appendChild(group);
        messagesElement.scrollTop = messagesElement.scrollHeight;
        consentOptionsElement = group;
    }

    function resetConversation() {
        conversationVersion += 1;
        if (activeRequest) {
            window.clearTimeout(activeRequest.timeoutId);
            activeRequest.controller.abort();
            activeRequest = null;
        }

        state.messages = [];
        state.conversationToken = null;
        state.consentPrompt = null;
        state.contactPermissionGranted = false;
        state.leadBrief = null;
        saveState();
        messagesElement.replaceChildren();
        messagesElement.setAttribute('aria-busy', 'false');
        status.textContent = '';
        input.value = '';
        input.disabled = false;
        sendButton.disabled = false;
        sendButton.setAttribute('aria-label', 'Send message');
        sendButton.innerHTML = '<i class="fa-solid fa-arrow-up"></i>';
        quickOptionsElement = null;
        consentOptionsElement = null;
        leadBriefElement = null;
        appendMessage('assistant', greeting);
        renderQuickOptions();
        if (!panel.hidden) {
            input.focus();
        }
    }

    function setOpen(isOpen) {
        panel.hidden = !isOpen;
        toggle.setAttribute('aria-expanded', String(isOpen));
        if (isOpen) {
            input.focus();
            messagesElement.scrollTop = messagesElement.scrollHeight;
        }
    }

    state.messages.forEach(function (message) {
        renderMessage(message.role, message.content);
    });
    if (state.messages.length === 0) {
        appendMessage('assistant', greeting);
        renderQuickOptions();
    } else if (state.messages.length === 1 &&
        state.messages[0].role === 'assistant' &&
        state.messages[0].content === greeting) {
        renderQuickOptions();
    }
    if (state.leadBrief) {
        renderLeadBrief(state.leadBrief);
    }
    renderConsentOptions(state.consentPrompt);

    toggle.addEventListener('click', function () {
        setOpen(panel.hidden);
    });
    closeButton.addEventListener('click', function () {
        setOpen(false);
        toggle.focus();
    });
    newConversationButton.addEventListener('click', resetConversation);

    form.addEventListener('submit', async function (event) {
        event.preventDefault();
        var message = input.value.trim();
        if (!message || sendButton.disabled) {
            return;
        }

        if (containsSensitiveCredential(message)) {
            status.textContent = 'Please remove passwords, API keys or confidential information before continuing. Start a new conversation if this chat already contains sensitive details.';
            return;
        }
        if (!state.contactPermissionGranted && containsPersonalContactInfo(message)) {
            status.textContent = 'Please remove contact details for now. ReliaServe will ask separately before collecting them for an enquiry summary.';
            return;
        }

        var requestVersion = conversationVersion;
        var controller = new AbortController();
        var timedOut = false;
        var timeoutId = window.setTimeout(function () {
            timedOut = true;
            controller.abort();
        }, requestTimeoutMs);
        activeRequest = { controller: controller, timeoutId: timeoutId };
        var pendingMessage = renderMessage('user', message);
        var loadingIndicator = renderLoadingIndicator();
        if (quickOptionsElement) {
            quickOptionsElement.remove();
            quickOptionsElement = null;
        }
        if (consentOptionsElement) {
            consentOptionsElement.remove();
            consentOptionsElement = null;
        }
        input.value = '';
        status.textContent = '';
        messagesElement.setAttribute('aria-busy', 'true');
        sendButton.disabled = true;
        sendButton.setAttribute('aria-label', 'Sending message');
        sendButton.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>';
        input.disabled = true;
        var historyCommitted = false;

        try {
            var requestBody = {
                messages: state.messages.concat([{ role: 'user', content: message }]).slice(-24)
            };
            if (state.conversationToken) {
                requestBody.conversationToken = state.conversationToken;
            }
            var response = await fetch(chatApiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                cache: 'no-store',
                signal: controller.signal,
                body: JSON.stringify(requestBody)
            });
            if (requestVersion !== conversationVersion) {
                return;
            }
            var result = {};
            try {
                var payload = await response.json();
                if (payload && typeof payload === 'object') {
                    result = payload;
                }
            } catch (error) {
                console.error('Sales agent received an invalid server response.', error);
            }
            if (!response.ok) {
                var requestId = response.headers.get('x-vercel-id');
                var errorMessage = typeof result.error === 'string'
                    ? result.error
                    : 'The chat API returned HTTP ' + response.status + ' without an error message.';
                if (requestId) {
                    errorMessage += ' Reference: ' + requestId;
                }
                throw new Error(errorMessage);
            }
            if (result.clearConversation === true) {
                resetConversation();
                status.textContent = typeof result.text === 'string' ? result.text : 'Your previous enquiry details were cleared.';
                return;
            }
            var acceptedUserMessage = typeof result.acceptedUserMessage === 'string'
                ? result.acceptedUserMessage
                : message;
            rememberMessage('user', acceptedUserMessage);
            historyCommitted = true;
            if (typeof result.text === 'string' && result.text.trim()) {
                appendMessage('assistant', result.text.trim());
            } else if (result.leadBrief) {
                appendMessage('assistant', 'Your brief is ready. Review it below and send it to ReliaServe on WhatsApp.');
            } else {
                appendMessage('assistant', 'I’m sorry, I couldn’t form a reply just now. Please try again or contact ReliaServe directly.');
            }
            renderLeadBrief(result.leadBrief);
            state.conversationToken = typeof result.conversationToken === 'string'
                ? result.conversationToken
                : null;
            state.consentPrompt = result.consentPrompt === 'summary' || result.consentPrompt === 'contact'
                ? result.consentPrompt
                : null;
            state.contactPermissionGranted = result.contactPermissionGranted === true;
            renderConsentOptions(state.consentPrompt);
            saveState();
            status.textContent = '';
        } catch (error) {
            if (requestVersion === conversationVersion) {
                console.error('Sales agent request failed.', error);
                if (!historyCommitted) {
                    pendingMessage.remove();
                    input.value = message;
                }
                status.textContent = timedOut
                    ? 'The request timed out. Your message is ready to retry.'
                    : error instanceof TypeError
                        ? 'Could not reach the chat API. For local testing, start the project with `npm run chatbot:mock`.'
                        : error instanceof Error ? error.message : 'The assistant could not reply. Please try again.';
                renderConsentOptions(state.consentPrompt);
            }
        } finally {
            window.clearTimeout(timeoutId);
            if (activeRequest && activeRequest.controller === controller) {
                activeRequest = null;
            }
            if (requestVersion === conversationVersion) {
                loadingIndicator.remove();
                messagesElement.setAttribute('aria-busy', 'false');
                sendButton.disabled = false;
                sendButton.setAttribute('aria-label', 'Send message');
                sendButton.innerHTML = '<i class="fa-solid fa-arrow-up"></i>';
                input.disabled = false;
                input.focus();
            }
        }
    });
}());
