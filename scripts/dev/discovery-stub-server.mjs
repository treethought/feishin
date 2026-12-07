#!/usr/bin/env node
/* eslint-disable @typescript-eslint/explicit-function-return-type -- This is a
 * dependency-free Node harness with no TypeScript build step; JSDoc return
 * annotations here would add noise without adding any checked types. */
/**
 * Local test double for the slskd REST surface used by
 * `src/main/features/core/discovery/slskd.ts`.
 *
 * Run it (Node 22, no dependencies):
 *
 *   node scripts/dev/discovery-stub-server.mjs
 *
 * Then point the Feishin discovery download settings at it:
 *
 *   base URL: http://127.0.0.1:5180
 *   API key:  stub-key
 *
 * Environment:
 *
 *   DISCOVERY_STUB_PORT     listening port, default 5180
 *   DISCOVERY_STUB_API_KEY  required `X-API-Key` value, default `stub-key`
 *   DISCOVERY_STUB_TRANSFER_WINDOW_MS  how long a seeded transfer takes to reach
 *                          100%, default 90000; lower it to exercise the
 *                          completed-transfer routes without waiting
 *
 * What it fakes (every route requires the `X-API-Key` header):
 *
 *   POST   /api/v0/searches                    create a search; reports incomplete
 *   GET    /api/v0/searches/:id                first poll incomplete, second complete
 *   GET    /api/v0/searches/:id/responses      the fixtures on their own
 *   POST   /api/v0/transfers/downloads/batches 201, no failures
 *   GET    /api/v0/transfers/downloads         transfers that progress with wall time
 *   DELETE /api/v0/transfers/downloads/:u/:id  cancels and keeps the record; `?remove=true` drops it (204)
 *   DELETE /api/v0/transfers/downloads/all/completed  drops every finished transfer (204)
 *   DELETE /api/v0/searches/:id                204
 *
 * Fixtures: two deterministic peers offering Portishead - Dummy (1994).
 * `lossless_archivist` has all 10 tracks as flac plus a cover and an nfo, with a
 * free upload slot. `mp3_320_completist` has the same release as 320 kbps mp3 but
 * is missing track 7 (Roads), which is what exercises partial-track matching.
 */
import { randomUUID } from 'node:crypto';
import http from 'node:http';

const PORT = Number(process.env.DISCOVERY_STUB_PORT ?? 5180);
const API_KEY = process.env.DISCOVERY_STUB_API_KEY ?? 'stub-key';

const API_PREFIX = '/api/v0';

const SEARCH_TIMEOUT_SECONDS = 15;

/** How long a seeded transfer takes to reach 100%, in wall-clock milliseconds. */
const TRANSFER_WINDOW_MS = Number(process.env.DISCOVERY_STUB_TRANSFER_WINDOW_MS ?? 90_000);
const TRANSFER_STAGGER_MS = 5_000;

const startedAt = Date.now();

const TRACKS = [
    { durationMs: 305_000, title: 'Mysterons' },
    { durationMs: 254_000, title: 'Sour Times' },
    { durationMs: 235_000, title: 'Strangers' },
    { durationMs: 256_000, title: 'It Could Be Sweet' },
    { durationMs: 313_000, title: 'Wandering Star' },
    { durationMs: 234_000, title: 'Numb' },
    // Track 7 is deliberately absent from the mp3 peer.
    { durationMs: 305_000, title: 'Roads' },
    { durationMs: 219_000, title: 'Pedestal' },
    { durationMs: 301_000, title: 'Biscuit' },
    { durationMs: 306_000, title: 'Glory Box' },
];

const MISSING_TRACK_INDEX = 6;

const LOSSLESS_PEER = {
    folder: String.raw`Music\Lossless\Portishead\Dummy (1994)`,
    queueLength: 0,
    uploadSpeed: 6_400_000,
    username: 'lossless_archivist',
};

const LOSSY_PEER = {
    folder: String.raw`Music\MP3\Portishead\Dummy (1994)`,
    queueLength: 4,
    uploadSpeed: 1_024_000,
    username: 'mp3_320_completist',
};

const trackNumber = (index) => String(index + 1).padStart(2, '0');

const flacSize = (durationMs) => Math.round((durationMs / 1000) * 125_000);
const mp3Size = (durationMs) => Math.round((durationMs / 1000) * 40_000);

const flacFile = (track, index) => ({
    bitDepth: 16,
    bitRate: 1000,
    filename: `${LOSSLESS_PEER.folder}\\${trackNumber(index)} - ${track.title}.flac`,
    isLocked: false,
    length: track.durationMs,
    sampleRate: 44_100,
    size: flacSize(track.durationMs),
});

const mp3File = (track, index) => ({
    bitRate: 320,
    filename: `${LOSSY_PEER.folder}\\${trackNumber(index)}. ${track.title}.mp3`,
    isLocked: index >= 8,
    length: track.durationMs,
    sampleRate: 44_100,
    size: mp3Size(track.durationMs),
});

const LOSSLESS_FILES = [
    ...TRACKS.map(flacFile),
    {
        bitDepth: null,
        bitRate: null,
        filename: `${LOSSLESS_PEER.folder}\\cover.jpg`,
        isLocked: false,
        length: null,
        sampleRate: null,
        size: 512_000,
    },
    {
        bitDepth: null,
        bitRate: null,
        filename: `${LOSSLESS_PEER.folder}\\Dummy.nfo`,
        isLocked: false,
        length: null,
        sampleRate: null,
        size: 4_096,
    },
];

const LOSSY_FILES = TRACKS.map(mp3File).filter((_file, index) => index !== MISSING_TRACK_INDEX);

const SEARCH_RESPONSES = [
    {
        fileCount: LOSSLESS_FILES.length,
        files: LOSSLESS_FILES,
        freeUploadSlot: true,
        hasFreeUploadSlot: true,
        lockedFileCount: 0,
        queueLength: LOSSLESS_PEER.queueLength,
        uploadSpeed: LOSSLESS_PEER.uploadSpeed,
        username: LOSSLESS_PEER.username,
    },
    {
        fileCount: LOSSY_FILES.length,
        files: LOSSY_FILES,
        freeUploadSlot: false,
        hasFreeUploadSlot: false,
        lockedFileCount: LOSSY_FILES.filter((file) => file.isLocked).length,
        queueLength: LOSSY_PEER.queueLength,
        uploadSpeed: LOSSY_PEER.uploadSpeed,
        username: LOSSY_PEER.username,
    },
];

/** id -> { polls, searchText }. The first poll answers incomplete, later ones complete. */
const searches = new Map();

/** Flat transfer list; the GET handler regroups it per peer and directory. */
const transfers = [];

const percentFor = (index) => {
    const elapsed = Date.now() - startedAt - index * TRANSFER_STAGGER_MS;

    if (elapsed <= 0) {
        return 0;
    }

    if (elapsed >= TRANSFER_WINDOW_MS) {
        return 100;
    }

    return Math.round((elapsed / TRANSFER_WINDOW_MS) * 10_000) / 100;
};

const stateFor = (percent) => {
    if (percent >= 100) {
        return 'Completed, Succeeded';
    }

    if (percent > 0) {
        return 'InProgress';
    }

    return 'Queued, Remotely';
};

const percentToBytes = (percent, size) => Math.round((percent / 100) * size);

const transferOf = (entry, index) => {
    const percent = entry.cancelled ? 0 : percentFor(index);

    return {
        averageSpeed: percent > 0 && percent < 100 ? 1_200_000 : 0,
        bytesRemaining: entry.size - percentToBytes(percent, entry.size),
        bytesTransferred: percentToBytes(percent, entry.size),
        direction: 'Download',
        filename: entry.filename,
        id: entry.id,
        percentComplete: percent,
        size: entry.size,
        startOffset: 0,
        state: entry.cancelled ? 'Cancelled, Local' : stateFor(percent),
    };
};

const groupedTransfers = () => {
    const groups = new Map();

    transfers.forEach((entry, index) => {
        const key = `${entry.username}\u0000${entry.directory}`;
        const group = groups.get(key) ?? { directories: new Map(), username: entry.username };

        const directory = group.directories.get(entry.directory) ?? {
            directory: entry.directory,
            files: [],
        };

        directory.files.push(transferOf(entry, index));
        group.directories.set(entry.directory, directory);
        groups.set(key, group);
    });

    return [...groups.values()].map((group) => ({
        directories: [...group.directories.values()],
        username: group.username,
    }));
};

const addTransfer = ({ directory, filename, size, username }) => {
    const existing = transfers.find(
        (entry) => entry.filename === filename && entry.username === username,
    );

    if (existing) {
        return existing;
    }

    const entry = { directory, filename, id: randomUUID(), size, username };
    transfers.push(entry);

    return entry;
};

// Seed the queue so `GET /api/v0/transfers/downloads` shows movement even before
// any batch is enqueued.
TRACKS.slice(0, 3).forEach((track, index) => {
    addTransfer({
        directory: LOSSLESS_PEER.folder,
        filename: LOSSLESS_FILES[index].filename,
        size: LOSSLESS_FILES[index].size,
        username: LOSSLESS_PEER.username,
    });
});

const sendJson = (res, status, body) => {
    const payload = JSON.stringify(body, null, 2);

    res.writeHead(status, {
        'Content-Length': Buffer.byteLength(payload),
        'Content-Type': 'application/json',
    });
    res.end(payload);
};

const sendEmpty = (res, status) => {
    res.writeHead(status);
    res.end();
};

/** Printed for every DELETE so the caller can see the method, path and query it sent. */
const logRequest = (req, status, note) => {
    console.log(`[stub] ${req.method} ${req.url} -> ${status}${note ? ` (${note})` : ''}`);
};

const readBody = (req) =>
    new Promise((resolve, reject) => {
        const chunks = [];

        req.on('data', (chunk) => chunks.push(chunk));
        req.on('error', reject);
        req.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');

            if (!raw) {
                resolve({});
                return;
            }

            try {
                resolve(JSON.parse(raw));
            } catch (error) {
                reject(error);
            }
        });
    });

const directoryOf = (filename) =>
    filename
        .split(/[\\/]+/)
        .slice(0, -1)
        .join('\\');

const createSearch = async (req, res) => {
    const body = await readBody(req);
    const id = typeof body.id === 'string' && body.id ? body.id : randomUUID();
    const searchText = typeof body.searchText === 'string' ? body.searchText : '';

    searches.set(id, { polls: 0, searchText });

    sendJson(res, 201, {
        fileCount: 0,
        id,
        isComplete: false,
        responseCount: 0,
        responses: [],
        searchText,
        searchTimeout: body.searchTimeout ?? SEARCH_TIMEOUT_SECONDS,
        state: 'InProgress',
    });
};

const pollSearch = (res, id, includeResponses) => {
    const search = searches.get(id);

    if (!search) {
        sendJson(res, 404, { error: `search ${id} not found` });
        return;
    }

    search.polls += 1;

    if (search.polls === 1) {
        sendJson(res, 200, {
            fileCount: 0,
            id,
            isComplete: false,
            responseCount: 0,
            responses: [],
            searchText: search.searchText,
            state: 'InProgress',
        });
        return;
    }

    sendJson(res, 200, {
        fileCount: SEARCH_RESPONSES.reduce((total, entry) => total + entry.fileCount, 0),
        id,
        isComplete: true,
        responseCount: SEARCH_RESPONSES.length,
        responses: includeResponses ? SEARCH_RESPONSES : [],
        searchText: search.searchText,
        state: 'Completed, Succeeded',
    });
};

const createBatch = async (req, res) => {
    const body = await readBody(req);
    const files = Array.isArray(body.files) ? body.files : [];
    const username = typeof body.username === 'string' ? body.username : 'unknown_peer';
    const batchId = typeof body.id === 'string' && body.id ? body.id : randomUUID();

    const created = files.map((file) =>
        addTransfer({
            directory: directoryOf(String(file.filename ?? '')),
            filename: String(file.filename ?? ''),
            size: Number(file.size ?? 0),
            username,
        }),
    );

    sendJson(res, 201, {
        batch: {
            files: created.map((entry) => entry.id),
            id: batchId,
            searchId: body.searchId ?? null,
            username,
        },
        failures: [],
    });
};

const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const path = url.pathname;
    const method = req.method ?? 'GET';
    const searchMatch = path.match(/^\/api\/v0\/searches\/([^/]+)$/);
    const responsesMatch = path.match(/^\/api\/v0\/searches\/([^/]+)\/responses$/);
    const cancelMatch = path.match(/^\/api\/v0\/transfers\/downloads\/([^/]+)\/([^/]+)$/);

    if (req.headers['x-api-key'] !== API_KEY) {
        sendJson(res, 401, { error: 'missing or invalid X-API-Key header' });
        return;
    }

    try {
        if (path === `${API_PREFIX}/searches` && method === 'POST') {
            await createSearch(req, res);
            return;
        }

        if (searchMatch && method === 'GET') {
            pollSearch(
                res,
                decodeURIComponent(searchMatch[1]),
                url.searchParams.get('includeResponses') === 'true',
            );
            return;
        }

        if (searchMatch && method === 'DELETE') {
            searches.delete(decodeURIComponent(searchMatch[1]));
            sendEmpty(res, 204);
            return;
        }

        if (responsesMatch && method === 'GET') {
            sendJson(res, 200, {
                id: decodeURIComponent(responsesMatch[1]),
                responses: SEARCH_RESPONSES,
            });
            return;
        }

        if (path === `${API_PREFIX}/transfers/downloads/batches` && method === 'POST') {
            await createBatch(req, res);
            return;
        }

        if (path === `${API_PREFIX}/transfers/downloads` && method === 'GET') {
            sendJson(res, 200, groupedTransfers());
            return;
        }

        if (path === `${API_PREFIX}/transfers/downloads/all/completed` && method === 'DELETE') {
            const before = transfers.length;

            // Indexes shift as entries are dropped, so walk backwards.
            for (let index = transfers.length - 1; index >= 0; index -= 1) {
                if (!transfers[index].cancelled && percentFor(index) >= 100) {
                    transfers.splice(index, 1);
                }
            }

            logRequest(req, 204, `cleared ${before - transfers.length} transfer(s)`);
            sendEmpty(res, 204);
            return;
        }

        if (cancelMatch && method === 'DELETE') {
            const username = decodeURIComponent(cancelMatch[1]);
            const taskId = decodeURIComponent(cancelMatch[2]);
            const remove = url.searchParams.get('remove') === 'true';
            const entry = transfers.find(
                (candidate) => candidate.username === username && candidate.id === taskId,
            );

            if (entry) {
                if (remove) {
                    transfers.splice(transfers.indexOf(entry), 1);
                } else {
                    entry.cancelled = true;
                }

                logRequest(req, 204, `remove=${remove}`);
                sendEmpty(res, 204);
                return;
            }

            // slskd answers 404 for a transfer it no longer holds, which is the
            // case the adapter treats as already done.
            logRequest(req, 404, `remove=${remove} (no such transfer)`);
            sendJson(res, 404, { error: `transfer ${taskId} of ${username} not found` });
            return;
        }

        sendJson(res, 404, { error: `no route for ${method} ${path}` });
    } catch (error) {
        sendJson(res, 400, { error: String(error) });
    }
});

server.listen(PORT, '127.0.0.1', () => {
    console.log(`discovery stub listening on http://127.0.0.1:${PORT}`);
    console.log(`every route requires the header: X-API-Key: ${API_KEY}`);
    console.log(`fixtures: ${SEARCH_RESPONSES.length} peers for Portishead - Dummy (1994)`);
});
