(function () {
    'use strict';

    var storageKey = 'reliaserve-sales-agent-v1';
    var greeting = 'Hi! I’m ReliaServe’s AI website and IT consultant. First, what type of business do you run?';
    var state = {
        messages: [],
        leadBriefCreated: false
    };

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
                state.leadBriefCreated = parsedState.leadBriefCreated === true;
            }
        }
    } catch (error) {
        console.warn('Sales agent session history could not be restored.', error);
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
        '    <span class="sales-agent-heading"><strong>ReliaServe Assistant</strong><small>Website &amp; IT Consultant</small></span>',
        '    <button class="sales-agent-close" type="button" aria-label="Close chat"><i class="fa-solid fa-xmark"></i></button>',
        '  </header>',
        '  <div class="sales-agent-messages" role="log" aria-live="polite" aria-relevant="additions text"></div>',
        '  <p class="sales-agent-status" role="status" aria-live="polite"></p>',
        '  <form class="sales-agent-form">',
        '    <label class="sales-agent-sr-only" for="salesAgentInput">Your message</label>',
        '    <input id="salesAgentInput" name="message" maxlength="1600" placeholder="Type your message..." autocomplete="off" required>',
        '    <button type="submit" aria-label="Send message"><i class="fa-solid fa-arrow-up"></i></button>',
        '  </form>',
        '  <p class="sales-agent-disclaimer">Please don’t share passwords or sensitive information.</p>',
        '</section>'
    ].join('');
    document.body.appendChild(root);

    var toggle = root.querySelector('.sales-agent-toggle');
    var panel = root.querySelector('.sales-agent-panel');
    var closeButton = root.querySelector('.sales-agent-close');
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
            sessionStorage.setItem(storageKey, JSON.stringify(state));
        } catch (error) {
            console.warn('Sales agent conversation could not be saved for this session.', error);
        }
    }

    function renderMessage(role, text) {
        var message = document.createElement('div');
        message.className = 'sales-agent-message sales-agent-message-' + role;
        message.textContent = text;
        messagesElement.appendChild(message);
        messagesElement.scrollTop = messagesElement.scrollHeight;
        return message;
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
        if (handoffUrl.protocol !== 'https:' || handoffUrl.hostname !== 'wa.me') {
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
        messagesElement.appendChild(brief);
        messagesElement.scrollTop = messagesElement.scrollHeight;
        state.leadBriefCreated = true;
        saveState();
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
    }

    toggle.addEventListener('click', function () {
        setOpen(panel.hidden);
    });
    closeButton.addEventListener('click', function () {
        setOpen(false);
        toggle.focus();
    });

    form.addEventListener('submit', async function (event) {
        event.preventDefault();
        var message = input.value.trim();
        if (!message || sendButton.disabled) {
            return;
        }

        var pendingMessage = renderMessage('user', message);
        var loadingIndicator = renderLoadingIndicator();
        input.value = '';
        status.textContent = '';
        messagesElement.setAttribute('aria-busy', 'true');
        sendButton.disabled = true;
        sendButton.setAttribute('aria-label', 'Sending message');
        sendButton.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>';
        input.disabled = true;
        var historyCommitted = false;

        try {
            var response = await fetch(chatApiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                cache: 'no-store',
                body: JSON.stringify({
                    messages: state.messages.concat([{ role: 'user', content: message }]).slice(-24),
                    leadBriefCreated: state.leadBriefCreated
                })
            });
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
            rememberMessage('user', message);
            historyCommitted = true;
            if (typeof result.text === 'string' && result.text.trim()) {
                appendMessage('assistant', result.text.trim());
            } else if (result.leadBrief) {
                appendMessage('assistant', 'Your brief is ready. Review it below and send it to ReliaServe on WhatsApp.');
            } else {
                appendMessage('assistant', 'I’m sorry, I couldn’t form a reply just now. Please try again or contact ReliaServe directly.');
            }
            renderLeadBrief(result.leadBrief);
            status.textContent = '';
        } catch (error) {
            console.error('Sales agent request failed.', error);
            if (!historyCommitted) {
                pendingMessage.remove();
                input.value = message;
            }
            status.textContent = error instanceof TypeError
                ? 'Could not reach the chat API. For local testing, start the project with `npx vercel dev`; a static preview does not run the /api/chat function.'
                : error instanceof Error ? error.message : 'The assistant could not reply. Please try again.';
        } finally {
            loadingIndicator.remove();
            messagesElement.setAttribute('aria-busy', 'false');
            sendButton.disabled = false;
            sendButton.setAttribute('aria-label', 'Send message');
            sendButton.innerHTML = '<i class="fa-solid fa-arrow-up"></i>';
            input.disabled = false;
            input.focus();
        }
    });
}());
