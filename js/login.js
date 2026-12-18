(function () {
    // ---------- LOGIN / AUTHENTICATION ----------
    // Everything about who's allowed in: the on-device login (create/verify/change/
    // reset), the password-field UX (show/hide, Caps Lock warning), and the Fixed
    // section's password gate (a second password check, reusing the same account
    // credentials, before the Brand & Price master config can be opened).
    //
    // This file never touches ledger data (rows/meta/fixedConfig) directly — once a
    // login or the Fixed gate succeeds, it hands off to inventory.js via the
    // window.AppInventory bridge below.

    const { saveWithRetry, loadWithRetry } = window.AppStorage;

    function escapeHtml(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    const EYE_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7Z"/><circle cx="12" cy="12" r="3"/></svg>`;
    const EYE_OFF_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 7 11 7a17.6 17.6 0 0 1-3.06 3.94M6.6 6.6C3.7 8.4 1 12 1 12s4 7 11 7a10.1 10.1 0 0 0 5.4-1.6M1 1l22 22"/><path d="M14.12 14.12A3 3 0 1 1 9.88 9.88"/></svg>`;


    // ---------- POSTGRESQL API COMMUNICATION ----------
    async function apiRequest(url, options = {}) {
        const hasBody = options.body !== undefined;

        const response = await fetch(url, {
            ...options,
            credentials: 'same-origin',
            headers: {
                ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
                ...(options.headers || {})
            },
            body: hasBody
                ? JSON.stringify(options.body)
                : undefined
        });

        const responseText = await response.text();

        let data = {};

        if (responseText) {
            try {
                data = JSON.parse(responseText);
            } catch {
                throw new Error('The server returned an invalid response.');
            }
        }

        if (!response.ok) {
            const error = new Error(
                data.error || `Request failed (${response.status}).`
            );

            error.status = response.status;
            error.data = data;

            throw error;
        }

        return data;
    }

    // Shared API interface for the frontend.
    window.AppAPI = {
    request: apiRequest
    };
    // ---------- WORKSPACE RETRIEVAL ----------
async function fetchAvailableWorkspaces() {
    const result = await apiRequest('/api/workspaces');

    if (!Array.isArray(result.workspaces)) {
        throw new Error('Could not retrieve available workspaces.');
    }

    availableWorkspaces = result.workspaces;

    return availableWorkspaces;
}


    // ---------- WORKSPACE SELECTION INTERFACE ----------
    function renderWorkspacePicker() {
        const area = document.getElementById('loginFormArea');
        if (!area || !currentUser) return;

        const choices = availableWorkspaces.map(workspace => {
            const id = String(workspace.id);

            if (!/^[1-9]\d*$/.test(id)) return '';

            const type = workspace.workspace_type === 'team'
                ? 'Team Workspace'
                : 'Personal Workspace';

            return `
                <button
                    type="button"
                    class="login-submit-btn"
                    style="width:100%;margin-bottom:10px;"
                    onclick="selectWorkspace('${id}')">
                    ${escapeHtml(workspace.name)}
                    <span style="display:block;font-size:11px;opacity:.7;">
                        ${type} · ${escapeHtml(workspace.role)}
                    </span>
                </button>
            `;
        }).join('');

        area.innerHTML = `
            <div class="login-form">
                <div class="welcome-returning">
                    Welcome, <strong>${escapeHtml(currentUser.username)}</strong>
                </div>

                <div class="login-hint">
                    Select the workspace you want to access.
                </div>

                <div id="workspaceError"
                     class="login-error"
                     style="display:none;"
                     role="alert"></div>

                ${choices || '<p>No available workspaces were found.</p>'}
            </div>
        `;
    }

    window.selectWorkspace = async function (workspaceId) {
        const workspace = availableWorkspaces.find(
            item => String(item.id) === String(workspaceId)
        );

        const errorEl = document.getElementById('workspaceError');

        if (!workspace) {
            if (errorEl) {
                errorEl.textContent = 'Invalid workspace selection.';
                errorEl.style.display = 'block';
            }
            return;
        }

        try {
            const buttons = document.querySelectorAll(
                '#loginFormArea button'
            );

            buttons.forEach(button => button.disabled = true);

            const result = await apiRequest(
                `/api/workspaces/${encodeURIComponent(workspaceId)}/select`,
                { method: 'POST' }
            );

            currentWorkspace = result.workspace;

            await afterLoginSuccess(currentUser.username);

        } catch (error) {
            console.error('Workspace selection failed:', error);

            if (errorEl) {
                errorEl.textContent = error.message ||
                    'Could not select this workspace.';
                errorEl.style.display = 'block';
            }

            document.querySelectorAll(
                '#loginFormArea button'
            ).forEach(button => button.disabled = false);
        }
    };

    // ---------- SERVER SESSION VERIFICATION ----------
    async function restoreServerSession() {
        try {
            const result = await apiRequest('/api/auth/me');

            currentUser = result.user;

            await fetchAvailableWorkspaces();

            try {
                const active = await apiRequest('/api/workspaces/current');
                currentWorkspace = active.workspace;
            } catch (error) {
                if (error.status === 400 || error.status === 401) {
                    currentWorkspace = null;
                } else {
                    throw error;
                }
            }

            return true;

        } catch (error) {
            if (error.status !== 401) {
                console.error('Session restoration failed:', error);
            }

            currentUser = null;
            currentWorkspace = null;
            availableWorkspaces = [];

            return false;
        }
    }

    let loginCreds = null;

    // PostgreSQL authentication state
    let currentUser = null;
    let availableWorkspaces = [];
    let currentWorkspace = null;

    function randomSalt() {
        if (window.crypto && crypto.getRandomValues) {
            const arr = new Uint8Array(16);
            crypto.getRandomValues(arr);
            return Array.from(arr).map(b => b.toString(16).padStart(2, '0')).join('');
        }
        // Fallback for the rare environment without the Web Crypto API. Still unique
        // per install, just not cryptographically strong — fine for a soft access
        // screen that was never meant to be real security anyway.
        return Math.random().toString(36).slice(2) + Date.now().toString(36);
    }

    async function hashPassword(password, salt) {
        const combined = salt + '::' + password;
        if (window.crypto && crypto.subtle && crypto.subtle.digest) {
            try {
                const enc = new TextEncoder();
                const data = enc.encode(combined);
                const hashBuffer = await crypto.subtle.digest('SHA-256', data);
                return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
            } catch (e) {
                console.warn('crypto.subtle.digest failed, falling back to a simple hash', e);
            }
        }
        // Fallback (non-cryptographic) hash for contexts without Web Crypto — e.g. some
        // very old or locked-down browsers opening this file directly. Weaker, but this
        // login was always documented as a soft access screen, not real authentication.
        let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
        for (let i = 0; i < combined.length; i++) {
            const ch = combined.charCodeAt(i);
            h1 = Math.imul(h1 ^ ch, 2654435761);
            h2 = Math.imul(h2 ^ ch, 1597334677);
        }
        h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
        h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
        return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0') + 'fallback';
    }


async function loadLoginCreds() {
    loginCreds = null;

    const authenticated = await restoreServerSession();

    if (!authenticated) {
        renderLoginForm('login');
        return;
    }

    if (currentWorkspace) {
        try {
            await afterLoginSuccess(currentUser.username);
        } catch (error) {
            console.error('Workspace restoration failed:', error);

            renderWorkspacePicker();

            const errorEl = document.getElementById('workspaceError');

            if (errorEl) {
                errorEl.textContent = error.message ||
                    'Could not load the selected workspace.';
                errorEl.style.display = 'block';
            }
        }

        return;
    }

    renderWorkspacePicker();
}

    // ---------- LOGIN UX HELPERS ----------
    // Small, reusable helpers behind the friendlier login form: a show/hide toggle for
    // password fields, a Caps Lock warning (a very common reason people get "locked
    // out" of a password they typed correctly), and consistent error display/clearing.

    function pwdFieldHTML(id, labelText, placeholder, autocomplete, enterAttr) {
        return `
        <label class="login-label" for="${id}">${labelText}</label>
        <div class="pwd-field">
          <input class="login-input" type="password" id="${id}" placeholder="${placeholder}" autocomplete="${autocomplete}"
            oninput="clearLoginError(this)"
            onkeyup="watchCapsLock(event,'${id}')"
            onblur="hideCapsWarning('${id}')"
            ${enterAttr}>
          <button type="button" class="pwd-toggle-btn" id="pwdToggle_${id}" aria-label="Show password" aria-pressed="false" onclick="togglePwdVisibility('${id}')">${EYE_ICON}</button>
        </div>
        <div class="caps-warning" id="capsWarn_${id}" style="display:none;" role="status">⇪ Caps Lock is on</div>
      `;
    }

    window.togglePwdVisibility = function (id) {
        const input = document.getElementById(id);
        const btn = document.getElementById('pwdToggle_' + id);
        if (!input || !btn) return;
        const nowShown = input.type === 'password';
        input.type = nowShown ? 'text' : 'password';
        btn.innerHTML = nowShown ? EYE_OFF_ICON : EYE_ICON;
        btn.setAttribute('aria-label', nowShown ? 'Hide password' : 'Show password');
        btn.setAttribute('aria-pressed', String(nowShown));
        // Keep focus (and the cursor at the end) in the field rather than jumping to the button.
        input.focus();
        const len = input.value.length;
        try { input.setSelectionRange(len, len); } catch (e) { /* not all input types support this */ }
    };

    window.watchCapsLock = function (event, id) {
        const warn = document.getElementById('capsWarn_' + id);
        if (!warn) return;
        const isOn = typeof event.getModifierState === 'function' && event.getModifierState('CapsLock');
        warn.style.display = isOn ? 'flex' : 'none';
    };

    window.hideCapsWarning = function (id) {
        const warn = document.getElementById('capsWarn_' + id);
        if (warn) warn.style.display = 'none';
    };

    window.clearLoginError = function (fromInput) {
        const errEl = document.getElementById('loginError');
        if (errEl && errEl.style.display !== 'none') {
            errEl.style.display = 'none';
            errEl.classList.remove('shake');
        }
        document.querySelectorAll('#loginFormArea .login-input.invalid').forEach(el => el.classList.remove('invalid'));
    };

    function showLoginFormError(msg, invalidIds) {
        const errEl = document.getElementById('loginError');
        if (!errEl) return;
        errEl.innerHTML = `<span aria-hidden="true">⚠</span><span>${escapeHtml(msg)}</span>`;
        errEl.style.display = 'flex';
        errEl.setAttribute('role', 'alert');
        errEl.classList.remove('shake');
        void errEl.offsetWidth; // restart the animation if the same error fires twice in a row
        errEl.classList.add('shake');
        (invalidIds || []).forEach(id => {
            const el = document.getElementById(id);
            if (el) el.classList.add('invalid');
        });
    }

    function setSubmitBusy(btn, busy, busyLabel, idleLabel) {
        if (!btn) return;
        btn.disabled = busy;
        const arrow = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M12 5l7 7-7 7"/></svg>`;
        btn.innerHTML = busy ? busyLabel : `${idleLabel} ${arrow}`;
    }


    let authMode = 'login';

    function renderLoginForm(mode = authMode) {
        const area = document.getElementById('loginFormArea');
        if (!area) return;

        authMode = mode;

        if (mode === 'register') {
            area.innerHTML = `
                <div class="login-form">
                    <label class="login-label" for="loginSetupUser">Choose a username</label>
                    <input class="login-input" type="text"
                        id="loginSetupUser"
                        placeholder="3–30 letters, numbers or underscores"
                        autocomplete="username"
                        oninput="clearLoginError(this)">

                    <label class="login-label" for="loginAccountType">Account type</label>
                    <select class="login-input" id="loginAccountType"
                        onchange="toggleTeamRegistrationFields()">
                        <option value="individual">Individual account</option>
                        <option value="team">Team account</option>
                    </select>

                    <div id="teamNameField" style="display:none;">
                        <label class="login-label" for="loginTeamName">Team name</label>
                        <input class="login-input" type="text"
                            id="loginTeamName"
                            placeholder="Enter your team name">
                    </div>

                    ${pwdFieldHTML(
                        'loginSetupPass',
                        'Choose a password',
                        'At least 12 characters',
                        'new-password',
                        ''
                    )}

                    ${pwdFieldHTML(
                        'loginSetupPassConfirm',
                        'Confirm password',
                        'Enter your password again',
                        'new-password',
                        "onkeydown=\"if(event.key==='Enter'){event.preventDefault();createLogin();}\""
                    )}

                    <div class="login-hint">
                        Use at least 12 characters. Keep your password private.
                    </div>

                    <div id="loginError" class="login-error"
                        style="display:none;" role="alert"></div>

                    <button class="login-submit-btn" id="loginSubmitBtn"
                        onclick="createLogin()">
                        Create Account
                    </button>

                    <button class="login-link-btn"
                        onclick="renderLoginForm('login')">
                        Already have an account? Sign in
                    </button>
                </div>
            `;

        } else {
            area.innerHTML = `
                <div class="login-form">
                    <label class="login-label" for="loginUsername">Username</label>
                    <input class="login-input" type="text"
                        id="loginUsername"
                        placeholder="Enter your username"
                        autocomplete="username"
                        oninput="clearLoginError(this)">

                    ${pwdFieldHTML(
                        'loginPass',
                        'Password',
                        'Enter your password',
                        'current-password',
                        "onkeydown=\"if(event.key==='Enter'){event.preventDefault();attemptLogin();}\""
                    )}

                    <div id="loginError" class="login-error"
                        style="display:none;" role="alert"></div>

                    <button class="login-submit-btn" id="loginSubmitBtn"
                        onclick="attemptLogin()">
                        Sign In
                    </button>

                    <button class="login-link-btn"
                        onclick="renderLoginForm('register')">
                        Don't have an account? Create one
                    </button>
                </div>
            `;
        }
    }

    window.toggleTeamRegistrationFields = function () {
        const type = document.getElementById('loginAccountType')?.value;
        const field = document.getElementById('teamNameField');

        if (field) {
            field.style.display = type === 'team' ? 'block' : 'none';
        }
    };


window.createLogin = async function () {
    const userEl = document.getElementById('loginSetupUser');
    const passEl = document.getElementById('loginSetupPass');
    const confirmEl = document.getElementById('loginSetupPassConfirm');
    const typeEl = document.getElementById('loginAccountType');
    const teamEl = document.getElementById('loginTeamName');
    const btn = document.getElementById('loginSubmitBtn');

    const username = (userEl.value || '').trim().toLowerCase();
    const password = passEl.value || '';
    const confirmPassword = confirmEl.value || '';
    const accountType = typeEl.value;
    const teamName = teamEl?.value.trim() || '';

    if (!/^[a-z0-9_]{3,30}$/.test(username)) {
        showLoginFormError(
            'Username must contain 3–30 letters, numbers or underscores.',
            ['loginSetupUser']
        );
        userEl.focus();
        return;
    }

    if (
        password.length < 12 ||
        new TextEncoder().encode(password).length > 72
    ) {
        showLoginFormError(
            'Password must be at least 12 characters and no more than 72 bytes.',
            ['loginSetupPass']
        );
        passEl.focus();
        return;
    }

    if (password !== confirmPassword) {
        showLoginFormError(
            'Your passwords do not match.',
            ['loginSetupPass', 'loginSetupPassConfirm']
        );
        confirmEl.value = '';
        confirmEl.focus();
        return;
    }

    if (accountType === 'team' &&
        (teamName.length < 2 || teamName.length > 100)) {
        showLoginFormError(
            'Team name must contain 2–100 characters.',
            ['loginTeamName']
        );
        teamEl.focus();
        return;
    }

    setSubmitBusy(btn, true, 'Creating account…', 'Create Account');

    try {
        const result = await apiRequest('/api/auth/register', {
            method: 'POST',
            body: {
                username,
                password,
                accountType,
                ...(accountType === 'team' ? { teamName } : {})
            }
        });

        currentUser = result.user;

        await fetchAvailableWorkspaces();

        if (availableWorkspaces.length === 0) {
            throw new Error('No workspace was found for this account.');
        }

        renderWorkspacePicker();

    } catch (error) {
        console.error('Account registration failed:', error);

        showLoginFormError(
            error.message || 'Account creation failed. Please try again.',
            []
        );

        setSubmitBusy(btn, false, '', 'Create Account');
    }
};


window.attemptLogin = async function () {
    const userEl = document.getElementById('loginUsername');
    const passEl = document.getElementById('loginPass');
    const btn = document.getElementById('loginSubmitBtn');

    const username = (userEl.value || '').trim().toLowerCase();
    const password = passEl.value || '';

    if (!username) {
        showLoginFormError('Please enter your username.', ['loginUsername']);
        userEl.focus();
        return;
    }

    if (!password) {
        showLoginFormError('Please enter your password.', ['loginPass']);
        passEl.focus();
        return;
    }

    setSubmitBusy(btn, true, 'Signing in…', 'Sign In');

    try {
        const result = await apiRequest('/api/auth/login', {
            method: 'POST',
            body: {
                username,
                password
            }
        });

        currentUser = result.user;

        await fetchAvailableWorkspaces();

        if (availableWorkspaces.length === 0) {
            throw new Error('No available workspace was found.');
        }

        passEl.value = '';

        renderWorkspacePicker();

    } catch (error) {
        console.error('Login failed:', error);

        showLoginFormError(
            error.message || 'Sign-in failed. Please try again.',
            []
        );

        passEl.value = '';
        setSubmitBusy(btn, false, '', 'Sign In');
    }
};


async function afterLoginSuccess(username) {
    if (!currentWorkspace) {
        renderWorkspacePicker();
        return;
    }

    const navUserEl = document.getElementById('navUser');

    if (navUserEl) {
        navUserEl.innerHTML =
            `Logged in as <strong>${escapeHtml(username)}</strong>`;
    }

    // Load data from the authorized PostgreSQL workspace.
    await window.AppInventory.activateWorkspace(currentWorkspace);

    // Prefill bartender only after metadata has loaded.
    window.AppInventory.prefillBartenderIfEmpty(username);

    // Open the application after successful data loading.
    enterSystem();
}

    window.doLogout = async function () {
    if (!confirm("Log out of your account?")) return;

    try {
        await apiRequest('/api/auth/logout', {
            method: 'POST'
        });

        currentUser = null;
        currentWorkspace = null;
        availableWorkspaces = [];
        loginCreds = null;

        const app = document.getElementById('app');
        const welcome = document.getElementById('welcomeScreen');

        if (app) app.style.display = 'none';
        if (welcome) welcome.classList.remove('hidden');

        const navUserEl = document.getElementById('navUser');
        if (navUserEl) navUserEl.textContent = '';

        renderLoginForm('login');

    } catch (error) {
        console.error('Logout failed:', error);
        alert('Could not log out. Please try again.');
    }
};

    window.showResetConfirm = function () {
        if (!confirm('Reset the login for this file? Anyone who opens it afterward will be able to set new credentials — only do this if you forgot yours.')) return;
        resetLogin();
    };

    async function resetLogin() {
        loginCreds = null;
        const ok = await saveWithRetry('stock_login', JSON.stringify(null));
        if (!ok) {
            alert("The reset didn't fully save due to a storage error — if you reopen this file before it resolves, your old login may still be there. Try again in a moment.");
        }
        renderLoginForm();
    }

    window.openChangePasswordModal = function () {
        document.getElementById('cpCurrent').value = '';
        document.getElementById('cpNew').value = '';
        document.getElementById('cpConfirm').value = '';
        document.getElementById('cpError').style.display = 'none';
        document.getElementById('changePasswordModal').classList.add('show');
        setTimeout(() => document.getElementById('cpCurrent').focus(), 0);
    };

    window.closeChangePasswordModal = function () {
        document.getElementById('changePasswordModal').classList.remove('show');
    };

    window.submitChangePassword = async function () {
        const curEl = document.getElementById('cpCurrent');
        const newEl = document.getElementById('cpNew');
        const confirmEl = document.getElementById('cpConfirm');
        const errEl = document.getElementById('cpError');
        const showErr = (msg) => { errEl.textContent = msg; errEl.style.display = 'block'; };

        if (!loginCreds) { showErr('No login is currently set up.'); return; }
        const curHash = await hashPassword(curEl.value || '', loginCreds.salt);
        if (curHash !== loginCreds.passwordHash) { showErr('Current password is incorrect.'); return; }
        if (!newEl.value) { showErr('Please enter a new password.'); return; }
        if (newEl.value !== confirmEl.value) { showErr('New passwords do not match.'); return; }

        const newSalt = randomSalt();
        const newHash = await hashPassword(newEl.value, newSalt);
        const newCreds = { username: loginCreds.username, passwordHash: newHash, salt: newSalt };
        const ok = await saveWithRetry('stock_login', JSON.stringify(newCreds));
        if (!ok) { showErr("Couldn't save the new password right now — please try again."); return; }
        loginCreds = newCreds;
        document.getElementById('changePasswordModal').classList.remove('show');
        window.AppInventory.flashStatus('PASSWORD UPDATED');
    };

    window.enterSystem = function () {
        const welcome = document.getElementById('welcomeScreen');
        const app = document.getElementById('app');
        if (welcome) welcome.classList.add('hidden');
        if (app) app.style.display = '';
    };


    // ---------- FIXED SECTION PASSWORD GATE ----------
    // Reuses the same account password as login — there's no separate "admin"
    // credential. On success, control passes to inventory.js's Fixed editor.
    window.openFixedGate = function () {
        const passEl = document.getElementById('fixedGatePass');
        const errEl = document.getElementById('fixedGateError');
        if (passEl) passEl.value = '';
        if (errEl) errEl.style.display = 'none';
        document.getElementById('fixedGateModal').classList.add('show');
        setTimeout(() => { if (passEl) passEl.focus(); }, 0);
    };

    window.closeFixedGate = function () {
        document.getElementById('fixedGateModal').classList.remove('show');
    };

    window.clearFixedGateError = function () {
        const errEl = document.getElementById('fixedGateError');
        if (errEl) errEl.style.display = 'none';
    };


window.submitFixedGate = async function () {
    const passEl = document.getElementById('fixedGatePass');
    const errEl = document.getElementById('fixedGateError');
    const btn = document.getElementById('fixedGateSubmitBtn');

    const password = passEl.value || '';

    if (!password) {
        errEl.textContent = 'Please enter your password.';
        errEl.style.display = 'block';
        passEl.focus();
        return;
    }

    btn.disabled = true;

    try {
        await apiRequest('/api/auth/verify-password', {
            method: 'POST',
            body: { password }
        });

        passEl.value = '';

        closeFixedGate();

        await window.AppInventory.openFixedEditor();

    } catch (error) {
        console.error('Fixed password verification failed:', error);

        errEl.textContent = error.message ||
            'Could not verify your password. Please try again.';

        errEl.style.display = 'block';

        passEl.value = '';
        passEl.focus();

    } finally {
        btn.disabled = false;
    }
};

    // Allow the inventory application to request a workspace switch.
    async function showWorkspacePicker() {
        if (!currentUser) {
            renderLoginForm('login');
            return;
        }

        try {
            await fetchAvailableWorkspaces();

            const app = document.getElementById('app');
            const welcome = document.getElementById('welcomeScreen');

            if (app) app.style.display = 'none';
            if (welcome) welcome.classList.remove('hidden');

            renderWorkspacePicker();

        } catch (error) {
            console.error('Could not open workspace selector:', error);

            alert(
                error.message ||
                'Could not retrieve your available workspaces.'
            );
        }
    }

    window.renderLoginForm = renderLoginForm;

    window.AppLogin = {
    loadLoginCreds,
    showWorkspacePicker
};
})();