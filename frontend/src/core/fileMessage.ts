// dimos's files.File (dimos/msgs/files/File.py), little-endian: <f64 ts><u32 uri length, top bits flags><uri>[<u16 hash length><hash>][data: the rest]
// flags: bit31 sha256 (`sha256:<64 hex>`), bit30 no data (a header only); otherwise the rest is the data, empty = an empty file

export const FILE_TYPE = "files.File"

const HAS_SHA256 = 0x80000000
const NO_DATA = 0x40000000
const URI_LENGTH = NO_DATA - 1

export interface FileMessage {
    /** seconds since the epoch the message was made */
    ts: number
    /** the file's path, relative to the module that serves it */
    uri: string
    /** `sha256:<64 hex>` */
    sha256?: string
    /** the file's bytes; absent: a header only */
    data?: Uint8Array
}

export function encodeFile(file: FileMessage): Uint8Array {
    const uri = new TextEncoder().encode(file.uri)
    const hash = file.sha256 === undefined ? null : new TextEncoder().encode(file.sha256)
    const data = file.data
    const bytes = new Uint8Array(8 + 4 + uri.length + (hash ? 2 + hash.length : 0) + (data?.length ?? 0))
    const view = new DataView(bytes.buffer)
    view.setFloat64(0, file.ts, true)
    view.setUint32(8, (uri.length | (hash ? HAS_SHA256 : 0) | (data ? 0 : NO_DATA)) >>> 0, true)
    bytes.set(uri, 12)
    let offset = 12 + uri.length
    if (hash) {
        view.setUint16(offset, hash.length, true)
        bytes.set(hash, offset + 2)
        offset += 2 + hash.length
    }
    if (data) {
        bytes.set(data, offset)
    }
    return bytes
}

/** Reads a File (its data a copy of its own); throws when the bytes are shorter than their header says. */
export function decodeFile(bytes: Uint8Array): FileMessage {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const need = (offset: number, length: number) => {
        if (offset + length > bytes.length) {
            throw new Error(`files.File cut short: ${bytes.length} bytes, its header needs ${offset + length}`)
        }
    }
    need(0, 12)
    const ts = view.getFloat64(0, true)
    const length = view.getUint32(8, true)
    const uriLength = length & URI_LENGTH
    need(12, uriLength)
    const file: FileMessage = { ts, uri: new TextDecoder().decode(bytes.subarray(12, 12 + uriLength)) }
    let offset = 12 + uriLength
    if (length & HAS_SHA256) {
        need(offset, 2)
        const hashLength = view.getUint16(offset, true)
        need(offset + 2, hashLength)
        file.sha256 = new TextDecoder().decode(bytes.subarray(offset + 2, offset + 2 + hashLength))
        offset += 2 + hashLength
    }
    if (!(length & NO_DATA)) {
        file.data = bytes.slice(offset)
    }
    return file
}
