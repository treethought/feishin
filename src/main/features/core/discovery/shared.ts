import axios from 'axios';

import packageJson from '../../../../../package.json';

/**
 * MusicBrainz and ListenBrainz both require a descriptive User-Agent and both
 * allow one request per second per client, answering violations with 503 or 429.
 * Every request to either service goes through one queue so the limit holds even
 * when several panels load at once.
 */
const MIN_REQUEST_INTERVAL_MS = 1000;

const RETRY_DELAY_MS = MIN_REQUEST_INTERVAL_MS * 2;

const REQUEST_TIMEOUT_MS = 10_000;

export const MUSICBRAINZ_USER_AGENT = `${packageJson.name}/${packageJson.version} ( ${packageJson.homepage} )`;

let lastRequestStartedAt = 0;
let queue: Promise<unknown> = Promise.resolve();

const delay = (ms: number): Promise<void> =>
    new Promise((resolve) => {
        setTimeout(resolve, ms);
    });

export const rateLimited = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(async () => {
        const waitMs = Math.max(0, MIN_REQUEST_INTERVAL_MS - (Date.now() - lastRequestStartedAt));
        if (waitMs > 0) {
            await delay(waitMs);
        }
        lastRequestStartedAt = Date.now();
        return task();
    });

    queue = run.then(
        () => undefined,
        () => undefined,
    );

    return run;
};

type RequestOptions = {
    headers?: Record<string, string>;
    params?: Record<string, number | string>;
};

const fetchOnce = async <T>(url: string, options: RequestOptions, attempt: number): Promise<T> => {
    try {
        const response = await axios.get<T>(url, {
            headers: { 'User-Agent': MUSICBRAINZ_USER_AGENT, ...options.headers },
            params: options.params,
            timeout: REQUEST_TIMEOUT_MS,
        });

        return response.data;
    } catch (error) {
        const status = axios.isAxiosError(error) ? error.response?.status : undefined;

        // One retry only: a client that keeps hammering a throttled MetaBrainz
        // service gets 100% of its requests declined, so backing off is the
        // only correct response. Callers surface the second failure.
        if (attempt === 0 && (status === 429 || status === 503)) {
            await delay(RETRY_DELAY_MS);
            // The retry starts a new request, so restart the interval here too.
            // Otherwise the next queued request sees a stale timestamp and can
            // fire immediately after the retry, breaking the one-per-second rule.
            lastRequestStartedAt = Date.now();
            return fetchOnce<T>(url, options, attempt + 1);
        }

        throw error;
    }
};

export const requestJson = <T>(url: string, options: RequestOptions = {}): Promise<T> =>
    rateLimited(() => fetchOnce<T>(url, options, 0));
