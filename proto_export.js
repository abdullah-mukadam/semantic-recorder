// CSP-Safe Protobuf Encoder - No eval() required
// Manual implementation for HybridSession/HybridEvent schema

// Protobuf wire types
const WIRE_TYPE = {
    VARINT: 0,
    FIXED64: 1,
    LENGTH_DELIMITED: 2,
    FIXED32: 5
};

// Encode a varint
function encodeVarint(value) {
    const bytes = [];
    value = value >>> 0; // Ensure unsigned
    while (value > 127) {
        bytes.push((value & 0x7F) | 0x80);
        value >>>= 7;
    }
    bytes.push(value);
    return bytes;
}

// Encode a field key (field number + wire type)
function encodeKey(fieldNumber, wireType) {
    return encodeVarint((fieldNumber << 3) | wireType);
}

// Encode a string as length-delimited
function encodeString(value) {
    const encoder = new TextEncoder();
    const bytes = encoder.encode(value || "");
    return [...encodeVarint(bytes.length), ...bytes];
}

// Encode a double (64-bit float)
function encodeDouble(value) {
    const buffer = new ArrayBuffer(8);
    new Float64Array(buffer)[0] = value;
    return [...new Uint8Array(buffer)];
}

// Encode CustomTarget message
function encodeCustomTarget(target) {
    if (!target) return [];

    const fields = [];

    // Field 1: selector (string)
    if (target.selector) {
        fields.push(...encodeKey(1, WIRE_TYPE.LENGTH_DELIMITED));
        fields.push(...encodeString(target.selector));
    }

    // Field 2: tag (string)
    if (target.tag) {
        fields.push(...encodeKey(2, WIRE_TYPE.LENGTH_DELIMITED));
        fields.push(...encodeString(target.tag));
    }

    // Field 3: text (string)
    if (target.text) {
        fields.push(...encodeKey(3, WIRE_TYPE.LENGTH_DELIMITED));
        fields.push(...encodeString(target.text));
    }

    return fields;
}

// Encode HybridEvent message
function encodeHybridEvent(event) {
    const fields = [];

    // Field 1: source (string)
    const source = String(event.source || "");
    if (source) {
        fields.push(...encodeKey(1, WIRE_TYPE.LENGTH_DELIMITED));
        fields.push(...encodeString(source));
    }

    // Field 2: timestamp (double)
    const timestamp = Number(event.timestamp || 0);
    if (timestamp) {
        fields.push(...encodeKey(2, WIRE_TYPE.FIXED64));
        fields.push(...encodeDouble(timestamp));
    }

    // Field 3: type (string)
    const type = String(event.type || "");
    if (type) {
        fields.push(...encodeKey(3, WIRE_TYPE.LENGTH_DELIMITED));
        fields.push(...encodeString(type));
    }

    // Field 4: action (string)
    const action = String(event.action || "");
    if (action) {
        fields.push(...encodeKey(4, WIRE_TYPE.LENGTH_DELIMITED));
        fields.push(...encodeString(action));
    }

    // Field 5: value (string)
    const value = String(event.value || "");
    if (value) {
        fields.push(...encodeKey(5, WIRE_TYPE.LENGTH_DELIMITED));
        fields.push(...encodeString(value));
    }

    // Field 6: target (CustomTarget message)
    if (event.target) {
        const targetBytes = encodeCustomTarget(event.target);
        if (targetBytes.length > 0) {
            fields.push(...encodeKey(6, WIRE_TYPE.LENGTH_DELIMITED));
            fields.push(...encodeVarint(targetBytes.length));
            fields.push(...targetBytes);
        }
    }

    // Field 7: text (for copy/paste/cut events)
    const text = String(event.text || "");
    if (text) {
        fields.push(...encodeKey(7, WIRE_TYPE.LENGTH_DELIMITED));
        fields.push(...encodeString(text));
    }

    // Field 8: data (for tab_switch and other events with nested data)
    if (event.data && typeof event.data === 'object') {
        const dataJson = JSON.stringify(event.data);
        fields.push(...encodeKey(8, WIRE_TYPE.LENGTH_DELIMITED));
        fields.push(...encodeString(dataJson));
    }

    return fields;
}

// Encode HybridSession message (only semantic events for compact size)
function encodeHybridSession(events) {
    const fields = [];

    // Field 1: repeated HybridEvent (only custom/semantic events)
    for (const event of events) {
        // Filter rrweb events: Keep semantic context (Snapshots), discard noise (Mouse Moves)
        if (event.source === "rrweb") {
            const type = event.data?.type;
            // Type 2: Full Snapshot (CRITICAL for context)
            // Type 4: Incremental Snapshot (Mutations - necessary for state updates)
            // Type 3: Mouse Move (NOISY - exclude)
            if (type !== 2 && type !== 4) continue;
        }

        const eventBytes = encodeHybridEvent(event);
        fields.push(...encodeKey(1, WIRE_TYPE.LENGTH_DELIMITED));
        fields.push(...encodeVarint(eventBytes.length));
        fields.push(...eventBytes);
    }

    return new Uint8Array(fields);
}

// Main export function
export async function exportToProtobuf(events) {
    console.log(`📦 Encoding ${events.length} events to protobuf...`);
    const buffer = encodeHybridSession(events);
    console.log(`✅ Encoded ${buffer.length} bytes`);
    return buffer;
}