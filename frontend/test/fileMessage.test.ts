// files.File (core/fileMessage.ts): the wire form dimos/msgs/files/File.py writes, byte for byte, and every optional part round trip
import { assertEquals, assertThrows } from "jsr:@std/assert@1"
import { decodeFile, encodeFile, type FileMessage } from "../src/core/fileMessage.ts"

const HASH = `sha256:${"ab".repeat(32)}`
const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
const fromHex = (text: string) => new Uint8Array(text.match(/../g)!.map((pair) => parseInt(pair, 16)))

// what File.py's lcm_encode wrote (struct.pack "<dI", "<H"), so both sides read one format
const FULL_FROM_PYTHON = "000000000000f83f0f0000806d65736865732f626173652e6f626a47007368613235363a" + "6162".repeat(32) + "010203"
const HEADER_FROM_PYTHON = "000000000000f83f0d00004068617264776172652e75736461"
const PLAIN_FROM_PYTHON = "000000000000f83f07000000612f622e73746c010203"

Deno.test("the bytes are File.py's: every part, a bare header, and the plain <ts><uri length><uri><data>", () => {
    const full: FileMessage = { ts: 1.5, uri: "meshes/base.obj", sha256: HASH, data: new Uint8Array([1, 2, 3]) }
    assertEquals(hex(encodeFile(full)), FULL_FROM_PYTHON)
    assertEquals(decodeFile(fromHex(FULL_FROM_PYTHON)), full)
    assertEquals(hex(encodeFile({ ts: 1.5, uri: "hardware.usda" })), HEADER_FROM_PYTHON)
    assertEquals(decodeFile(fromHex(HEADER_FROM_PYTHON)), { ts: 1.5, uri: "hardware.usda" })
    assertEquals(hex(encodeFile({ ts: 1.5, uri: "a/b.stl", data: new Uint8Array([1, 2, 3]) })), PLAIN_FROM_PYTHON)
    assertEquals(decodeFile(fromHex(PLAIN_FROM_PYTHON)), { ts: 1.5, uri: "a/b.stl", data: new Uint8Array([1, 2, 3]) })
})

Deno.test("a header only, an empty file and a file are three different things", () => {
    const header = decodeFile(encodeFile({ ts: 3, uri: "a.obj", sha256: HASH }))
    const empty = decodeFile(encodeFile({ ts: 3, uri: "a.obj", sha256: HASH, data: new Uint8Array() }))
    const file = decodeFile(encodeFile({ ts: 3, uri: "a.obj", sha256: HASH, data: new Uint8Array([9]) }))
    assertEquals(header.data, undefined, "no data: a header only")
    assertEquals(empty.data, new Uint8Array(), "data of length 0: an empty file")
    assertEquals(file.data, new Uint8Array([9]))
})

Deno.test("hash and data each optional, alone or together", () => {
    for (const file of [{ ts: 0, uri: "x" }, { ts: 0, uri: "x", sha256: HASH }, { ts: 0, uri: "x", data: new Uint8Array([7]) }, { ts: 0, uri: "x", sha256: HASH, data: new Uint8Array([7]) }] as FileMessage[]) {
        assertEquals(decodeFile(encodeFile(file)), file)
    }
    assertEquals(decodeFile(encodeFile({ ts: 0, uri: "ünï/çødé.usda", data: new Uint8Array([0]) })).uri, "ünï/çødé.usda", "the uri's length is in bytes, not characters")
})

Deno.test("a view into a bigger buffer reads as itself, and its data doesn't share that buffer", () => {
    const bytes = encodeFile({ ts: 2, uri: "b.stl", data: new Uint8Array([4, 5]) })
    const padded = new Uint8Array(bytes.length + 10)
    padded.set(bytes, 5)
    const decoded = decodeFile(padded.subarray(5, 5 + bytes.length))
    assertEquals([decoded.uri, decoded.data], ["b.stl", new Uint8Array([4, 5])])
    assertEquals(decoded.data!.buffer.byteLength, 2, "a copy, so caching it doesn't keep the whole message")
})

Deno.test("bytes shorter than their header says throw", () => {
    const bytes = encodeFile({ ts: 0, uri: "hardware.usda", sha256: HASH })
    for (const cut of [5, 12, 20, bytes.length - 1]) {
        assertThrows(() => decodeFile(bytes.subarray(0, cut)))
    }
})
