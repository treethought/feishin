import axios from 'axios';
import { randomUUID } from 'node:crypto';

import log from '/@/main/logger';
import {
    DownloadBackend,
    DownloadBackendConfig,
    DownloadCandidate,
    DownloadCandidateFile,
    DownloadQuery,
    DownloadSearchResult,
    DownloadTask,
    DownloadTaskState,
    EnqueueResult,
} from '/@/shared/types/discovery-types';

const AUDIO_EXTENSIONS = new Set([
    'aif',
    'aiff',
    'alac',
    'flac',
    'm4a',
    'mp3',
    'ogg',
    'opus',
    'wav',
    'wma',
]);

const LOSSLESS_EXTENSIONS = new Set(['aif', 'aiff', 'alac', 'flac', 'wav']);

/** A search that matches fewer than this many requested tracks is not worth showing. */
const MIN_MATCHED_TRACKS = 3;

/** Share of a title's words that must appear in a peer filename to count as matched. */
const MATCH_TOKEN_RATIO = 0.8;

const CONTROL_TIMEOUT_MS = 10_000;
const SEARCH_POLL_INTERVAL_MS = 1000;
const SEARCH_POLL_TIMEOUT_MS = 20_000;
/** slskd takes this in milliseconds: 15 meant 15ms, so every search timed out instantly. */
const SEARCH_TIMEOUT_MS = 15_000;

// slskd's TransferStates member names are not confirmed for this API version, so
// transfers are classified by lowercased substring instead of exact enum names.
const COMPLETED_STATE_TOKENS = ['completed', 'succeeded'];
const DOWNLOADING_STATE_TOKENS = ['downloading', 'inprogress'];
const ERRORED_STATE_TOKENS = ['errored', 'failed', 'rejected', 'timedout'];

type SlskdBatchResponse = {
    batch?: unknown;
    failures?: { filename: string }[];
};

type SlskdSearchFile = {
    bitRate?: null | number;
    filename: string;
    isLocked?: boolean;
    length?: null | number;
    size?: number;
};

type SlskdSearchResponse = {
    fileCount?: number;
    files?: SlskdSearchFile[];
    freeUploadSlot?: boolean;
    hasFreeUploadSlot?: boolean;
    lockedFileCount?: number;
    queueLength?: number;
    uploadSpeed?: number;
    username: string;
};

type SlskdSearchState = {
    id?: string;
    isComplete?: boolean;
    responseCount?: number;
    responses?: SlskdSearchResponse[];
    state?: string;
};

type SlskdTransfer = {
    bytesTransferred?: number;
    direction?: string;
    filename: string;
    id: string;
    percentComplete?: number;
    size?: number;
    state?: string;
};

type SlskdTransferDirectory = {
    directory: string;
    files?: SlskdTransfer[];
};

type SlskdTransferGroup = {
    directories?: SlskdTransferDirectory[];
    username: string;
};

const delay = (ms: number): Promise<void> =>
    new Promise((resolve) => {
        setTimeout(resolve, ms);
    });

const basenameOf = (filename: string): string => filename.split(/[\\/]/).pop() ?? '';

const stripExtension = (filename: string): string => {
    const dot = filename.lastIndexOf('.');

    return dot > 0 ? filename.slice(0, dot) : filename;
};

const extensionOf = (filename: string): string => {
    const base = basenameOf(filename);
    const dot = base.lastIndexOf('.');

    return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
};

/**
 * Peer filenames and catalog titles differ in accents, track numbers and
 * punctuation. Both sides go through this so `01 - Sour Times.flac` and
 * `Sour Times` compare equal.
 */
const normalizeTitle = (value: string): string =>
    value
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/^\s*(?:\d{1,3}[-._\s]+)+/, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .replace(/\s+/g, ' ');

const matchesTitle = (normalizedFilename: string, normalizedTitle: string): boolean => {
    if (!normalizedFilename || !normalizedTitle) {
        return false;
    }

    if (normalizedFilename.includes(normalizedTitle)) {
        return true;
    }

    const filenameTokens = new Set(normalizedFilename.split(' '));
    const titleTokens = normalizedTitle.split(' ');
    const shared = titleTokens.filter((token) => filenameTokens.has(token)).length;

    return shared / titleTokens.length >= MATCH_TOKEN_RATIO;
};

const averageBitrate = (files: DownloadCandidateFile[]): number => {
    if (files.length === 0) {
        return 0;
    }

    const total = files.reduce((sum, file) => sum + (file.bitrate ?? 0), 0);

    return total / files.length;
};

const isLossless = (files: DownloadCandidateFile[]): boolean =>
    files.length > 0 && files.every((file) => LOSSLESS_EXTENSIONS.has(file.extension));

/**
 * Rewards the same signals in the same order as `compareCandidates`, with weights
 * far enough apart that a later criterion can never outrank an earlier one.
 */
const scoreCandidate = (candidate: DownloadCandidate, titleCount: number): number => {
    const matchedRatio = titleCount > 0 ? candidate.matchedTrackCount / titleCount : 0;
    const score =
        matchedRatio * 1_000_000 +
        (candidate.freeUploadSlot ? 10_000 : 0) +
        Math.max(0, 1000 - candidate.queueLength) +
        Math.min(900, averageBitrate(candidate.files)) +
        (isLossless(candidate.files) ? 0.5 : 0);

    return Math.round(score * 100) / 100;
};

const compareCandidates = (a: DownloadCandidate, b: DownloadCandidate): number => {
    if (a.matchedTrackCount !== b.matchedTrackCount) {
        return b.matchedTrackCount - a.matchedTrackCount;
    }

    if (a.freeUploadSlot !== b.freeUploadSlot) {
        return a.freeUploadSlot ? -1 : 1;
    }

    if (a.queueLength !== b.queueLength) {
        return a.queueLength - b.queueLength;
    }

    const bitrateDelta = averageBitrate(b.files) - averageBitrate(a.files);

    if (bitrateDelta !== 0) {
        return bitrateDelta;
    }

    if (isLossless(a.files) !== isLossless(b.files)) {
        return isLossless(a.files) ? -1 : 1;
    }

    // Username settles every remaining tie, so the order never depends on sort
    // stability.
    return a.username.localeCompare(b.username);
};

/**
 * One candidate per peer response, holding only the files that match a requested
 * track. Peers also serve covers and logs; those never reach the UI.
 */
export const mapSearchResponses = (
    responses: SlskdSearchResponse[],
    requestedTitles: string[],
    searchId: string,
): DownloadCandidate[] => {
    const normalizedTitles = requestedTitles
        .map((title) => normalizeTitle(title))
        .filter((title) => title.length > 0);
    const minimumMatched = Math.min(MIN_MATCHED_TRACKS, normalizedTitles.length);
    const candidates: DownloadCandidate[] = [];

    for (const response of responses ?? []) {
        const files: DownloadCandidateFile[] = [];
        const matchedTitleIndexes = new Set<number>();

        for (const file of response.files ?? []) {
            const extension = extensionOf(file.filename);

            if (!AUDIO_EXTENSIONS.has(extension)) {
                continue;
            }

            const normalizedFilename = normalizeTitle(stripExtension(basenameOf(file.filename)));
            const matchedIndex =
                normalizedTitles.length === 0
                    ? -1
                    : normalizedTitles.findIndex(
                          (title, index) =>
                              // One file serves one track: skip titles already
                              // matched, or duplicate titles all collapse onto the
                              // first index and the match count undercounts.
                              !matchedTitleIndexes.has(index) &&
                              matchesTitle(normalizedFilename, title),
                      );

            if (normalizedTitles.length > 0 && matchedIndex === -1) {
                continue;
            }

            if (matchedIndex >= 0) {
                matchedTitleIndexes.add(matchedIndex);
            }

            files.push({
                bitrate: file.bitRate ?? null,
                durationSec: file.length ? Math.round(file.length / 1000) : null,
                extension,
                filename: file.filename,
                isLocked: Boolean(file.isLocked),
                size: file.size ?? 0,
            });
        }

        // With no tracklist to match against, any folder of audio files is a
        // usable result; otherwise the peer has to offer most of the release.
        const accepted =
            normalizedTitles.length === 0
                ? files.length > 0
                : matchedTitleIndexes.size >= minimumMatched;

        if (!accepted) {
            continue;
        }

        candidates.push({
            files,
            freeUploadSlot: Boolean(response.freeUploadSlot ?? response.hasFreeUploadSlot),
            matchedTrackCount: matchedTitleIndexes.size,
            queueLength: response.queueLength ?? 0,
            score: 0,
            searchId,
            username: response.username,
        });
    }

    return candidates;
};

export const scoreCandidates = (
    candidates: DownloadCandidate[],
    requestedTitles: string[],
): DownloadCandidate[] => {
    const titleCount = requestedTitles.filter((title) => normalizeTitle(title).length > 0).length;

    return candidates
        .map((candidate) => ({
            ...candidate,
            score: scoreCandidate(candidate, titleCount),
        }))
        .sort(compareCandidates);
};

const includesAny = (value: string, tokens: string[]): boolean =>
    tokens.some((token) => value.includes(token));

const mapTransferState = (state: string): DownloadTaskState => {
    const normalized = String(state ?? '').toLowerCase();

    if (includesAny(normalized, ERRORED_STATE_TOKENS)) {
        return 'errored';
    }

    if (normalized.includes('cancel')) {
        return 'cancelled';
    }

    if (includesAny(normalized, COMPLETED_STATE_TOKENS)) {
        return 'completed';
    }

    if (includesAny(normalized, DOWNLOADING_STATE_TOKENS)) {
        return 'downloading';
    }

    return 'queued';
};

const percentCompleteOf = (file: SlskdTransfer): number => {
    if (typeof file.percentComplete === 'number') {
        return Math.round(file.percentComplete * 100) / 100;
    }

    const size = file.size ?? 0;
    const transferred = file.bytesTransferred ?? 0;

    return size > 0 ? Math.round((transferred / size) * 10_000) / 100 : 0;
};

/**
 * Flattens slskd's peer -> directory -> files tree into the flat task list the UI
 * renders. `error` stays null because the per-transfer error field name is not
 * confirmed for this API version.
 */
export const mapTransferGroups = (groups: SlskdTransferGroup[]): DownloadTask[] =>
    (groups ?? []).flatMap((group) =>
        (group.directories ?? []).flatMap((directory) =>
            (directory.files ?? []).map((file) => ({
                batchId: null,
                bytesTransferred: file.bytesTransferred ?? 0,
                error: null,
                filename: file.filename,
                percent: percentCompleteOf(file),
                size: file.size ?? 0,
                state: mapTransferState(file.state ?? ''),
                taskId: file.id,
                username: group.username,
            })),
        ),
    );

export const createSlskdBackend = (config: DownloadBackendConfig): DownloadBackend => {
    // The key goes in a default header so no call site can forget it. Nothing in
    // this module logs request config or headers.
    const client = axios.create({
        baseURL: `${config.baseUrl.replace(/\/+$/, '')}/api/v0`,
        headers: { 'X-API-Key': config.apiKey },
        timeout: CONTROL_TIMEOUT_MS,
    });

    const search = async (query: DownloadQuery): Promise<DownloadSearchResult> => {
        try {
            const trackTitles = query.trackTitles ?? [];
            const searchId = randomUUID();
            const searchText = [query.artist, query.album]
                .filter((part) => Boolean(part?.trim()))
                .join(' ')
                .trim();

            await client.post('/searches', {
                fileLimit: 1000,
                filterResponses: true,
                id: searchId,
                minimumResponseFileCount: 1,
                responseLimit: 100,
                searchText,
                searchTimeout: SEARCH_TIMEOUT_MS,
            });

            const deadline = Date.now() + SEARCH_POLL_TIMEOUT_MS;
            let isComplete = false;
            let responses: SlskdSearchResponse[] = [];
            let responseCount = 0;

            while (!isComplete && Date.now() < deadline) {
                await delay(SEARCH_POLL_INTERVAL_MS);

                const { data } = await client.get<SlskdSearchState>(`/searches/${searchId}`, {
                    params: { includeResponses: true },
                });

                responses = data?.responses ?? [];
                // The search object counts peers the backend heard from; the
                // responses array can be shorter because slskd filters it.
                responseCount = data?.responseCount ?? responses.length;
                isComplete = data?.isComplete === true;
            }

            if (!isComplete) {
                // Partial results beat an empty panel, and slskd keeps collecting
                // responses after the deadline, so this is a warn and not a throw.
                // The count is the last one observed, so it is a lower bound.
                log.warn('slskd search hit the polling deadline; returning partial results', {
                    responseCount,
                    searchId,
                });
            }

            const candidates = scoreCandidates(
                mapSearchResponses(responses, trackTitles, searchId),
                trackTitles,
            );

            // Cleanup runs here because this is the only place a fruitless search
            // id exists: a search with no candidates carries its id nowhere else.
            // No candidate can be enqueued from it, so no batch can refer to it.
            if (candidates.length === 0) {
                await cancelSearch(searchId).catch((error) => {
                    log.warn('slskd search cleanup failed', { error: String(error) });
                });
            }

            return { candidates, responseCount };
        } catch (error) {
            log.error('slskd search failed', { error: String(error) });
            throw error;
        }
    };

    const enqueue = async (
        candidate: DownloadCandidate,
        filenames: string[],
    ): Promise<EnqueueResult> => {
        try {
            const requested = new Set(filenames);
            const files = candidate.files
                .filter((file) => requested.has(file.filename))
                .map((file) => ({ filename: file.filename, size: file.size }));

            if (files.length === 0) {
                return { enqueued: 0, failed: [], taskIds: [] };
            }

            const response = await client.post<SlskdBatchResponse>(
                '/transfers/downloads/batches',
                {
                    files,
                    id: randomUUID(),
                    searchId: candidate.searchId,
                    username: candidate.username,
                },
                { validateStatus: () => true },
            );

            if (response.status === 404) {
                throw new Error(
                    `${candidate.username} is no longer online. Search again for another source.`,
                );
            }

            if (response.status === 429) {
                throw new Error('slskd is busy right now. Try the download again in a moment.');
            }

            if (response.status === 200) {
                // 200 means slskd accepted the call but enqueued nothing at all.
                return {
                    enqueued: 0,
                    failed: files.map((file) => file.filename),
                    taskIds: [],
                };
            }

            if (response.status === 201 || response.status === 207) {
                const failed = (response.data?.failures ?? [])
                    .map((failure) => failure?.filename)
                    .filter((filename): filename is string => Boolean(filename));

                const enqueued = Math.max(0, files.length - failed.length);

                if (enqueued > 0) {
                    // The backend retains a search until it is deleted and the
                    // transfers are already queued at this point, so clean up here
                    // rather than leaving one search behind per download.
                    await cancelSearch(candidate.searchId).catch((error) => {
                        log.warn('slskd search cleanup failed', { error: String(error) });
                    });
                }

                // The batch endpoint does not report the transfer id it created for
                // each file, so no ids are returned here; `getQueue` reports the real
                // ids once slskd has created the transfers.
                return {
                    enqueued,
                    failed,
                    taskIds: [],
                };
            }

            throw new Error(`slskd could not enqueue the download batch (${response.status}).`);
        } catch (error) {
            log.error('slskd enqueue failed', { error: String(error) });
            throw error;
        }
    };

    const getQueue = async (): Promise<DownloadTask[]> => {
        try {
            const { data } = await client.get<SlskdTransferGroup[]>('/transfers/downloads');

            return mapTransferGroups(Array.isArray(data) ? data : []);
        } catch (error) {
            log.error('slskd queue fetch failed', { error: String(error) });
            throw error;
        }
    };

    const cancel = async (task: Pick<DownloadTask, 'taskId' | 'username'>): Promise<void> => {
        try {
            const response = await client.delete(
                `/transfers/downloads/${encodeURIComponent(task.username)}/${encodeURIComponent(
                    task.taskId,
                )}`,
                { validateStatus: () => true },
            );

            // A 404 means slskd has already dropped the transfer, which is the
            // state the caller asked for, so cancel stays idempotent.
            if (response.status === 404 || response.status < 300) {
                return;
            }

            throw new Error(`slskd could not cancel that transfer (${response.status}).`);
        } catch (error) {
            log.error('slskd cancel failed', { error: String(error) });
            throw error;
        }
    };

    /**
     * `cancel` keeps the queue record; the same path with `remove=true` is the
     * only difference between stopping a transfer and dropping its record.
     */
    const remove = async (task: Pick<DownloadTask, 'taskId' | 'username'>): Promise<void> => {
        try {
            const response = await client.delete(
                `/transfers/downloads/${encodeURIComponent(task.username)}/${encodeURIComponent(
                    task.taskId,
                )}`,
                { params: { remove: true }, validateStatus: () => true },
            );

            if (response.status === 404 || response.status < 300) {
                return;
            }

            throw new Error(`slskd could not remove that transfer (${response.status}).`);
        } catch (error) {
            log.error('slskd remove failed', { error: String(error) });
            throw error;
        }
    };

    const clearCompleted = async (): Promise<void> => {
        try {
            const response = await client.delete('/transfers/downloads/all/completed', {
                validateStatus: () => true,
            });

            if (response.status === 404 || response.status < 300) {
                return;
            }

            throw new Error(`slskd could not clear the completed transfers (${response.status}).`);
        } catch (error) {
            log.error('slskd clear completed failed', { error: String(error) });
            throw error;
        }
    };

    const cancelSearch = async (searchId: string): Promise<void> => {
        try {
            const response = await client.delete(`/searches/${encodeURIComponent(searchId)}`, {
                validateStatus: () => true,
            });

            if (response.status === 404 || response.status < 300) {
                return;
            }

            throw new Error(`slskd could not cancel that search (${response.status}).`);
        } catch (error) {
            log.error('slskd cancel search failed', { error: String(error) });
            throw error;
        }
    };

    return {
        cancel,
        cancelSearch,
        clearCompleted,
        enqueue,
        getQueue,
        id: 'slskd',
        remove,
        search,
    };
};
