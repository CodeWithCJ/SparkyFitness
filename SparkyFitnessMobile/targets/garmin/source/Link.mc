import Toybox.Communications;
import Toybox.Lang;
import Toybox.System;
import Toybox.WatchUi;

// The protocol's message types and version (agent-docs/garmin.md). A receiver
// ignores types and keys it does not know, so a newer phone stays readable.
// The background service reads them too (Inbound).
(:background)
module Protocol {
    const VERSION = 1;

    const KEY_TYPE = "type";
    const KEY_VERSION = "v";

    // Phone to watch.
    const TYPE_SNAPSHOT = "snapshot";
    const TYPE_ACCOUNT_CLEARED = "accountCleared";

    // Watch to phone.
    const TYPE_REQUEST_CONTEXT = "requestContext";
}

typedef OutboundMessage as Dictionary<Communications.TransmitKeyType, Communications.TransmitType>;

// The watch's side of the Connect IQ mailbox. Phone messages are handed over
// one call each, including any that waited while the app was closed; sends go
// out one at a time, because the next transmit should not start before the
// previous one has reported back.
class Link {
    // Nothing the watch sends today is worth holding a long line for: the
    // phone resends everything when the watch connects or asks.
    private const MAX_QUEUED = 4;

    private var _queue as Array<OutboundMessage>;
    private var _sending as Boolean;
    // Asked for everything again after a message that could not be stored,
    // and nothing has been stored since.
    private var _askedAfterFailure as Boolean;

    function initialize() {
        _queue = [] as Array<OutboundMessage>;
        _sending = false;
        _askedAfterFailure = false;
    }

    // Registering also delivers whatever waited in the mailbox; then the
    // phone is asked for a fresh snapshot, since it cannot know the app
    // opened.
    function start() as Void {
        Communications.registerForPhoneAppMessages(method(:onPhoneMessage));
        BackgroundRegistration.register();
        requestContext();
    }

    // One request waiting in the line is enough: the phone answers each one
    // with its whole snapshot. Answers whether a request is now waiting to go
    // out (false when the line was full and it was dropped).
    function requestContext() as Boolean {
        for (var i = 0; i < _queue.size(); i++) {
            var queuedType = _queue[i].get(Protocol.KEY_TYPE);
            if (queuedType instanceof Lang.String && queuedType.equals(Protocol.TYPE_REQUEST_CONTEXT)) {
                return true;
            }
        }
        SyncRequest.markRequested();
        return send({
            Protocol.KEY_TYPE => Protocol.TYPE_REQUEST_CONTEXT,
            Protocol.KEY_VERSION => Protocol.VERSION
        } as OutboundMessage);
    }

    // Messages arrive in order here; one the background service already
    // applied is dropped (Inbound.apply).
    function onPhoneMessage(msg as Communications.PhoneAppMessage) as Void {
        var result = Inbound.apply(msg.data);
        var stored = result == Inbound.SNAPSHOT || result == Inbound.ACCOUNT_CLEARED;
        if (stored || result == Inbound.STORAGE_FAILED) {
            // The phone answers a request with one whole message, so the page
            // stops saying it is waiting.
            SyncRequest.clear();
            NutrientList.refresh();
            WatchUi.requestUpdate();
        }
        if (stored) {
            _askedAfterFailure = false;
        } else if (result == Inbound.STORAGE_FAILED && !_askedAfterFailure) {
            // The phone counts the message as delivered and does not resend
            // a topic it thinks the watch has, so the watch asks for
            // everything again; once until something is stored, so a store
            // that stays full does not answer each resend with a request. Only
            // a request that is waiting to go out counts (onTransmitDone).
            _askedAfterFailure = requestContext();
        }
    }

    // Answers whether the message joined the line.
    private function send(message as OutboundMessage) as Boolean {
        if (_queue.size() >= MAX_QUEUED) {
            System.println("Link: send queue full, dropping a message");
            return false;
        }
        _queue.add(message);
        transmitNext();
        return true;
    }

    private function transmitNext() as Void {
        if (_sending || _queue.size() == 0) {
            return;
        }
        _sending = true;
        Communications.transmit(_queue[0], null, new LinkListener(method(:onTransmitDone)));
    }

    // A failed message is dropped, not retried: there is no outbox yet, and
    // the phone resends the snapshot when the watch reconnects anyway.
    function onTransmitDone(delivered as Boolean) as Void {
        if (!delivered) {
            System.println("Link: transmit failed");
            // A request that never left gets no answer: the page says what to
            // do at once instead of waiting.
            var type = _queue[0].get(Protocol.KEY_TYPE);
            if (type instanceof Lang.String && type.equals(Protocol.TYPE_REQUEST_CONTEXT)) {
                SyncRequest.clear();
                WatchUi.requestUpdate();
                // Whichever failure it answered, the phone never heard it, so
                // the next one may ask again.
                _askedAfterFailure = false;
            }
        }
        _queue = _queue.slice(1, null) as Array<OutboundMessage>;
        _sending = false;
        transmitNext();
    }
}

// Reports one transmit's outcome back to the Link.
class LinkListener extends Communications.ConnectionListener {
    private var _done as Method(delivered as Boolean) as Void;

    function initialize(done as Method(delivered as Boolean) as Void) {
        ConnectionListener.initialize();
        _done = done;
    }

    function onComplete() as Void {
        _done.invoke(true);
    }

    function onError() as Void {
        _done.invoke(false);
    }
}
