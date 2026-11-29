// files.File (core/fileMessage.ts): the wire form dimos/msgs/files/File.py writes, byte for byte, and both shapes round trip
import { assertEquals, assertThrows } from "jsr:@std/assert@1"
import { decodeFile, encodeFile, type FileMessage } from "../src/core/fileMessage.ts"

const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
const fromHex = (text: string) => new Uint8Array(text.match(/../g)!.map((pair) => parseInt(pair, 16)))

// struct.pack("<dI", ...) by the spec File.py follows (the uri length's bit 30 is "no data"), so both sides read one format
const FILE_FROM_PYTHON = "000000000000f83f0f0000006d65736865732f626173652e6f626a010203"
const NO_DATA_FROM_PYTHON = "000000000000f83f0d00004068617264776172652e75736461"
// the old sha256 flag (bit 31), ignored: what follows the uri is the data
const BIT31_FROM_PYTHON = "000000000000f83f0d00008068617264776172652e7573646109"

Deno.test("the bytes are File.py's: a file (the plain <ts><uri length><uri><data>) and one with no data", () => {
    const file: FileMessage = { ts: 1.5, uri: "meshes/base.obj", data: new Uint8Array([1, 2, 3]) }
    assertEquals(hex(encodeFile(file)), FILE_FROM_PYTHON)
    assertEquals(decodeFile(fromHex(FILE_FROM_PYTHON)), file)
    assertEquals(hex(encodeFile({ ts: 1.5, uri: "hardware.usda" })), NO_DATA_FROM_PYTHON)
    assertEquals(decodeFile(fromHex(NO_DATA_FROM_PYTHON)), { ts: 1.5, uri: "hardware.usda" })
    assertEquals(decodeFile(fromHex(BIT31_FROM_PYTHON)), { ts: 1.5, uri: "hardware.usda", data: new Uint8Array([9]) })
})

Deno.test("no data, an empty file and a file are three different things", () => {
    assertEquals(decodeFile(encodeFile({ ts: 3, uri: "a.obj" })), { ts: 3, uri: "a.obj" })
    assertEquals(decodeFile(encodeFile({ ts: 3, uri: "a.obj", data: new Uint8Array() })).data, new Uint8Array(), "data of length 0: an empty file")
    assertEquals(decodeFile(encodeFile({ ts: 3, uri: "a.obj", data: new Uint8Array([9]) })).data, new Uint8Array([9]))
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
    const bytes = encodeFile({ ts: 0, uri: "hardware.usda" })
    for (const cut of [5, 11, 20, bytes.length - 1]) {
        assertThrows(() => decodeFile(bytes.subarray(0, cut)))
    }
})
