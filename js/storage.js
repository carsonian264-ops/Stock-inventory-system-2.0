
(function () {
    // ---------- STORAGE ADAPTER ----------
    // Inventory data is stored in PostgreSQL through the Express API.
    // UI preferences remain in browser localStorage.

    const STORAGE_PREFIX = 'stockLedger::v1::';

    const API_RESOURCES = {
        stock_rows: {
            endpoint: '/api/inventory/rows',
            responseKey: 'rows',
            bodyKey: 'rows'
        },
        stock_meta: {
            endpoint: '/api/inventory/metadata',
            responseKey: 'metadata',
            bodyKey: null
        },
        stock_fixed: {
            endpoint: '/api/inventory/fixed',
            responseKey: 'fixedConfig',
            bodyKey: 'fixedConfig'
        },
        stock_history: {
            endpoint: '/api/inventory/history',
            responseKey: 'history',
            bodyKey: 'history'
        },
        stock_daily_tables: {
            endpoint: '/api/inventory/archives',
            responseKey: 'archives',
            bodyKey: 'archives'
        }
    };

    function storageKey(key, shared) {
        return STORAGE_PREFIX + (shared ? 'team::' : 'me::') + key;
    }

    function getApi() {
        if (!window.AppAPI || typeof window.AppAPI.request !== 'function') {
            throw new Error('The PostgreSQL API is not available.');
        }

        return window.AppAPI;
    }

    // ---------- RAW STORAGE INTERFACE ----------
    window.storage = {

        async get(key, shared = false) {
            const resource = API_RESOURCES[key];

            // PostgreSQL-backed application data.
            if (resource) {
                const result = await getApi().request(resource.endpoint);

                if (!Object.prototype.hasOwnProperty.call(result, resource.responseKey)) {
                    throw new Error(`Invalid server response for "${key}".`);
                }

                return {
                    key,
                    value: JSON.stringify(result[resource.responseKey]),
                    shared: false
                };
            }

            // Browser-only preferences.
            const raw = localStorage.getItem(storageKey(key, shared));

            if (raw === null) {
                throw new Error('Key not found: ' + key);
            }

            return { key, value: raw, shared };
        },

        async set(key, value, shared = false) {
            const resource = API_RESOURCES[key];

            if (resource) {
                let parsed;

                try {
                    parsed = JSON.parse(value);
                } catch {
                    throw new Error(`Invalid JSON supplied for "${key}".`);
                }

                const body = resource.bodyKey === null
                    ? parsed
                    : { [resource.bodyKey]: parsed };

                await getApi().request(resource.endpoint, {
                    method: 'PUT',
                    body
                });

                return { key, value, shared: false };
            }

            // Keep interface preferences local to this browser.
            localStorage.setItem(storageKey(key, shared), value);

            return { key, value, shared };
        },

        async delete(key, shared = false) {
            localStorage.removeItem(storageKey(key, shared));

            return { key, deleted: true, shared };
        },

        async list(prefix = '', shared = false) {
            const base = STORAGE_PREFIX + (shared ? 'team::' : 'me::');
            const keys = [];

            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i);

                if (key && key.startsWith(base + prefix)) {
                    keys.push(key.slice(base.length));
                }
            }

            return { keys, prefix, shared };
        }
    };

    // ---------- RETRY HELPERS ----------
    async function saveWithRetry(
        key,
        value,
        shared = false,
        retries = 3,
        baseDelayMs = 600
    ) {
        let lastErr = null;

        for (let attempt = 1; attempt <= retries; attempt++) {
            try {
                await window.storage.set(key, value, shared);
                return true;

            } catch (error) {
                lastErr = error;

                console.error(
                    `Storage write attempt ${attempt}/${retries} failed for "${key}"`,
                    error
                );

                // Validation, authentication and confirmation errors
                // must not be retried as though they were network failures.
                if (error.status && error.status < 500) {
                    break;
                }

                if (attempt < retries) {
                    await new Promise(resolve =>
                        setTimeout(resolve, baseDelayMs * attempt)
                    );
                }
            }
        }

        console.error(
            `Storage write failed for "${key}"`,
            lastErr
        );

        return false;
    }

    function withTimeout(promise, ms, label) {
        let timer;

        const timeout = new Promise((_, reject) => {
            timer = setTimeout(
                () => reject(new Error(`${label} timed out after ${ms}ms`)),
                ms
            );
        });

        return Promise.race([promise, timeout])
            .finally(() => clearTimeout(timer));
    }

    function looksLikeMissingKey(error) {
        const message = (
            error && error.message
                ? error.message
                : String(error || '')
        ).toLowerCase();

        return message.includes('not found') ||
            message.includes('no such key') ||
            message.includes('does not exist');
    }

    async function loadWithRetry(
        key,
        shared = false,
        retries = 3,
        baseDelayMs = 900,
        timeoutMs = 8000
    ) {
        let lastErr = null;

        for (let attempt = 1; attempt <= retries; attempt++) {
            try {
                return await withTimeout(
                    window.storage.get(key, shared),
                    timeoutMs,
                    `Loading "${key}"`
                );

            } catch (error) {
                lastErr = error;

                // Missing local preferences are normal.
                if (
                    !API_RESOURCES[key] &&
                    looksLikeMissingKey(error)
                ) {
                    return null;
                }

                // Authentication and validation failures are not transient.
                if (error.status && error.status < 500) {
                    throw error;
                }

                if (attempt < retries) {
                    console.warn(
                        `Storage read attempt ${attempt}/${retries} failed for "${key}"`,
                        error
                    );

                    const jitter = Math.random() * 200;

                    await new Promise(resolve =>
                        setTimeout(resolve, baseDelayMs * attempt + jitter)
                    );
                }
            }
        }

        console.error(
            `Storage read failed for "${key}"`,
            lastErr
        );

        throw lastErr;
    }

    window.AppStorage = {
        saveWithRetry,
        loadWithRetry
    };

})();
