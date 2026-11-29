// dimos's files.File (dimos/msgs/files/File.py), little-endian: <f64 ts><u32 uri length, bit 30 set when there's no data><uri>[data: the rest]
// with data it is the plain <ts><uri length><uri><data>; no data (a request, an announcement, or "can't serve it") differs from an empty file

export const FILE_TYPE = "files.File"

const NO_DATA = 0x40000000
const URI_LENGTH = NO_DATA - 1

export interface FileMessage {
    /** seconds since the epoch the message was made */
    ts: number
    /** the file's path, relative to the module that serves it */
    uri: string
    /** the file's bytes; absent: no data */
    data?: Uint8Array
}

export function encodeFile(file: FileMessage): Uint8Array {
    const uri = new TextEncoder().encode(file.uri)
    const data = file.data
    const bytes = new Uint8Array(8 + 4 + uri.length + (data?.length ?? 0))
    const view = new DataView(bytes.buffer)
    view.setFloat64(0, file.ts, true)
    view.setUint32(8, (uri.length | (data ? 0 : NO_DATA)) >>> 0, true)
    bytes.set(uri, 12)
    if (data) {
        bytes.set(data, 12 + uri.length)
    }
    return bytes
}

/** Reads a File (its data a copy of its own); throws when the bytes are shorter than their header says. */
export function decodeFile(bytes: Uint8Array): FileMessage {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const need = (length: number) => {
        if (length > bytes.length) {
            throw new Error(`files.File cut short: ${bytes.length} bytes, its header needs ${length}`)
        }
    }
    need(12)
    const ts = view.getFloat64(0, true)
    const length = view.getUint32(8, true)
    const uriLength = length & URI_LENGTH
    need(12 + uriLength)
    const file: FileMessage = { ts, uri: new TextDecoder().decode(bytes.subarray(12, 12 + uriLength)) }
    if (!(length & NO_DATA)) {
        file.data = bytes.slice(12 + uriLength)
    }
    return file
}
