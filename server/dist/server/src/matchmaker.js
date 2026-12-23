import { randomUUID } from 'node:crypto';
import { DRAWING_DURATION_MS, MATCH_INTERVAL_MS, } from '../../shared/src/protocol.js';
export const getTimeToNextBatch = (serverTime, batchIntervalMs = MATCH_INTERVAL_MS) => batchIntervalMs - (serverTime % batchIntervalMs);
export class Matchmaker {
    now;
    batchIntervalMs;
    matchDurationMs;
    random;
    createMatchId;
    logger;
    requesterQueue = [];
    painterPool = [];
    queuedPeers = new Map();
    activeMatches = new Map();
    matchedPeers = new Map();
    batchTimer;
    disposed = false;
    constructor(options = {}) {
        this.now = options.now ?? Date.now;
        this.batchIntervalMs = options.batchIntervalMs ?? MATCH_INTERVAL_MS;
        this.matchDurationMs = options.matchDurationMs ?? DRAWING_DURATION_MS;
        this.random = options.random ?? Math.random;
        this.createMatchId = options.createMatchId ?? randomUUID;
        this.logger = options.logger ?? (() => undefined);
        if (this.batchIntervalMs <= 0 || this.matchDurationMs <= 0) {
            throw new Error('Batch interval and match duration must be greater than zero');
        }
        this.scheduleNextBatch();
    }
    getNextBatchInMs() {
        return getTimeToNextBatch(this.now(), this.batchIntervalMs);
    }
    joinRequester(peer, text) {
        if (!this.isAvailable(peer)) {
            return false;
        }
        this.queuedPeers.set(peer, 'requester');
        this.requesterQueue.push({ peer, text });
        return true;
    }
    updateRequester(peer, text) {
        if (this.queuedPeers.get(peer) !== 'requester') {
            return false;
        }
        const queuedRequester = this.requesterQueue.find((requester) => requester.peer === peer);
        if (!queuedRequester) {
            return false;
        }
        queuedRequester.text = text;
        return true;
    }
    joinPainter(peer) {
        if (!this.isAvailable(peer)) {
            return false;
        }
        this.queuedPeers.set(peer, 'painter');
        this.painterPool.push(peer);
        return true;
    }
    leaveQueue(peer) {
        const role = this.queuedPeers.get(peer);
        if (!role) {
            return false;
        }
        if (role === 'requester') {
            const requesterIndex = this.requesterQueue.findIndex((requester) => requester.peer === peer);
            if (requesterIndex !== -1) {
                this.requesterQueue.splice(requesterIndex, 1);
            }
        }
        else {
            const painterIndex = this.painterPool.indexOf(peer);
            if (painterIndex !== -1) {
                this.painterPool.splice(painterIndex, 1);
            }
        }
        this.queuedPeers.delete(peer);
        return true;
    }
    deliver(peer, frame) {
        const matchId = this.matchedPeers.get(peer);
        const match = matchId ? this.activeMatches.get(matchId) : undefined;
        if (!matchId || !match || match.painter !== peer || !match.relayFallback) {
            return false;
        }
        if (!match.requester.isOpen()) {
            this.releaseMatch(matchId);
            if (peer.isOpen()) {
                peer.send({ type: 'peer_disconnected', matchId });
            }
            return true;
        }
        if (match.deliveryPending) {
            return false;
        }
        match.deliveryPending = true;
        match.requester.sendBinary(frame, (error) => {
            if (this.activeMatches.get(matchId) !== match) {
                return;
            }
            if (error) {
                match.deliveryPending = false;
                if (peer.isOpen()) {
                    peer.send({ type: 'error', code: 'server_error' });
                }
                this.logger('image_relay_failed');
                return;
            }
            this.completeDelivery(match);
        });
        return true;
    }
    relaySignal(peer, matchId, signal) {
        const match = this.activeMatches.get(matchId);
        if (!match || (match.requester !== peer && match.painter !== peer)) {
            return false;
        }
        if (match.relayFallback) {
            return true;
        }
        const recipient = match.requester === peer ? match.painter : match.requester;
        if (!recipient.isOpen()) {
            return false;
        }
        recipient.send({
            type: 'rtc_signal',
            matchId,
            from: match.requester === peer ? 'requester' : 'painter',
            signal,
        });
        return true;
    }
    requestRelay(peer, matchId) {
        const match = this.activeMatches.get(matchId);
        if (!match || (match.requester !== peer && match.painter !== peer)) {
            return false;
        }
        if (match.relayFallback) {
            return true;
        }
        if (match.p2pDeliveryStarted) {
            return false;
        }
        match.relayFallback = true;
        for (const participant of [match.requester, match.painter]) {
            if (participant.isOpen()) {
                participant.send({ type: 'relay_fallback', matchId });
            }
        }
        this.logger('match_relay_fallback');
        return true;
    }
    beginP2PDelivery(peer, matchId) {
        const match = this.activeMatches.get(matchId);
        if (!match ||
            match.painter !== peer ||
            match.deliveryPending) {
            return false;
        }
        if (match.relayFallback) {
            return true;
        }
        match.p2pDeliveryStarted = true;
        peer.send({ type: 'p2p_delivery_ready', matchId });
        return true;
    }
    cancelP2PDelivery(peer, matchId) {
        const match = this.activeMatches.get(matchId);
        if (!match ||
            match.painter !== peer ||
            !match.p2pDeliveryStarted ||
            match.deliveryPending ||
            match.relayFallback) {
            return false;
        }
        match.p2pDeliveryStarted = false;
        peer.send({ type: 'p2p_delivery_cancelled', matchId });
        return true;
    }
    confirmP2PDelivery(peer, matchId) {
        const match = this.activeMatches.get(matchId);
        if (!match ||
            match.requester !== peer ||
            !match.p2pDeliveryStarted ||
            match.deliveryPending) {
            return false;
        }
        this.completeDelivery(match);
        return true;
    }
    disconnect(peer) {
        this.leaveQueue(peer);
        const matchId = this.matchedPeers.get(peer);
        if (!matchId) {
            return;
        }
        const match = this.activeMatches.get(matchId);
        if (!match) {
            this.matchedPeers.delete(peer);
            return;
        }
        const remainingPeer = match.requester === peer ? match.painter : match.requester;
        this.releaseMatch(matchId);
        if (remainingPeer.isOpen()) {
            remainingPeer.send({ type: 'peer_disconnected', matchId });
        }
        this.logger('match_peer_disconnected');
    }
    runBatch() {
        if (this.disposed) {
            return;
        }
        this.removeDisconnectedQueueEntries();
        this.shuffle(this.requesterQueue);
        this.shuffle(this.painterPool);
        const matchCount = Math.min(this.requesterQueue.length, this.painterPool.length);
        for (let index = 0; index < matchCount; index += 1) {
            const requester = this.requesterQueue.shift();
            const painter = this.painterPool.shift();
            if (!requester || !painter) {
                continue;
            }
            this.queuedPeers.delete(requester.peer);
            this.queuedPeers.delete(painter);
            this.startMatch(requester, painter);
        }
    }
    close() {
        this.disposed = true;
        if (this.batchTimer) {
            clearTimeout(this.batchTimer);
            this.batchTimer = undefined;
        }
        for (const match of this.activeMatches.values()) {
            clearTimeout(match.timeout);
        }
        this.requesterQueue.length = 0;
        this.painterPool.length = 0;
        this.queuedPeers.clear();
        this.activeMatches.clear();
        this.matchedPeers.clear();
    }
    isAvailable(peer) {
        return peer.isOpen() && !this.queuedPeers.has(peer) && !this.matchedPeers.has(peer);
    }
    removeDisconnectedQueueEntries() {
        for (let index = this.requesterQueue.length - 1; index >= 0; index -= 1) {
            const requester = this.requesterQueue[index];
            if (requester && !requester.peer.isOpen()) {
                this.requesterQueue.splice(index, 1);
                this.queuedPeers.delete(requester.peer);
            }
        }
        for (let index = this.painterPool.length - 1; index >= 0; index -= 1) {
            const painter = this.painterPool[index];
            if (painter && !painter.isOpen()) {
                this.painterPool.splice(index, 1);
                this.queuedPeers.delete(painter);
            }
        }
    }
    shuffle(items) {
        for (let index = items.length - 1; index > 0; index -= 1) {
            const randomIndex = Math.min(index, Math.floor(this.random() * (index + 1)));
            const currentItem = items[index];
            const randomItem = items[randomIndex];
            if (currentItem !== undefined && randomItem !== undefined) {
                items[index] = randomItem;
                items[randomIndex] = currentItem;
            }
        }
    }
    startMatch(requester, painter) {
        const matchId = this.createMatchId();
        const timeout = setTimeout(() => this.timeoutMatch(matchId), this.matchDurationMs);
        timeout.unref();
        const match = {
            matchId,
            requester: requester.peer,
            painter,
            timeout,
            deliveryPending: false,
            relayFallback: false,
            p2pDeliveryStarted: false,
        };
        this.activeMatches.set(matchId, match);
        this.matchedPeers.set(requester.peer, matchId);
        this.matchedPeers.set(painter, matchId);
        const matchedMessage = {
            type: 'matched',
            matchId,
            endsAt: this.now() + this.matchDurationMs,
        };
        requester.peer.send({ ...matchedMessage, role: 'requester' });
        painter.send({ ...matchedMessage, role: 'painter', text: requester.text });
        this.logger('match_started');
    }
    timeoutMatch(matchId) {
        const match = this.activeMatches.get(matchId);
        if (!match) {
            return;
        }
        this.releaseMatch(matchId);
        if (match.requester.isOpen()) {
            match.requester.send({ type: 'match_timeout', matchId });
        }
        if (match.painter.isOpen()) {
            match.painter.send({ type: 'match_timeout', matchId });
        }
        this.logger('match_timeout');
    }
    releaseMatch(matchId) {
        const match = this.activeMatches.get(matchId);
        if (!match) {
            return;
        }
        clearTimeout(match.timeout);
        this.activeMatches.delete(matchId);
        this.matchedPeers.delete(match.requester);
        this.matchedPeers.delete(match.painter);
    }
    completeDelivery(match) {
        this.releaseMatch(match.matchId);
        if (match.requester.isOpen()) {
            match.requester.send({ type: 'delivered', matchId: match.matchId });
        }
        if (match.painter.isOpen()) {
            match.painter.send({ type: 'delivered', matchId: match.matchId });
        }
        this.logger('image_delivered');
    }
    scheduleNextBatch() {
        if (this.disposed) {
            return;
        }
        this.batchTimer = setTimeout(() => {
            this.runBatch();
            this.scheduleNextBatch();
        }, this.getNextBatchInMs());
        this.batchTimer.unref();
    }
}
