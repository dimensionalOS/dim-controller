// Network → Connect's bookkeeping: each stream's first marks, the page's start-up steps, and the ways it reaches Desktop.
import { assertEquals } from "jsr:@std/assert@1"
import { icePath, markStream, onPhone, pageSteps, pageWay, type StreamTiming, wayOfAddress } from "../src/core/connectTiming.ts"
import { Store } from "../src/core/store.ts"

Deno.test("a stream keeps its first marks: a resubscribe moves none, and nothing is marked before it was sent", () => {
    const timings = new Store<Record<string, StreamTiming>>({})
    markStream(timings, "dimos/odom/x.Y", "first", 5)
    assertEquals(timings.get(), {})
    markStream(timings, "dimos/odom/x.Y", "sent", 100)
    markStream(timings, "dimos/odom/x.Y", "accepted", 150)
    markStream(timings, "dimos/odom/x.Y", "first", 400)
    markStream(timings, "dimos/odom/x.Y", "sent", 900)
    markStream(timings, "dimos/odom/x.Y", "accepted", 950)
    markStream(timings, "dimos/odom/x.Y", "first", 990)
    assertEquals(timings.get(), { "dimos/odom/x.Y": { sent: 100, accepted: 150, first: 400 } })
})

Deno.test("addresses by range: loopback, Tailscale, private, else unknown", () => {
    assertEquals(["127.0.0.1", "localhost", "[::1]", "100.94.226.121", "fd7a:115c:a1e0::5", "m20.tail1234.ts.net", "192.168.1.5", "10.0.0.2", "172.20.1.1", "fe80::1", "jeffs-mac.local", "8.8.8.8", "172.32.0.1", "100.128.0.1", "fedora.example.com"].map(wayOfAddress), [
        "same machine", "same machine", "same machine", "Tailscale", "Tailscale", "Tailscale", "LAN", "LAN", "LAN", "LAN", "LAN", null, null, null, null,
    ])
})

Deno.test("the page's way: a loopback page on a phone is the app's remote tunnel; the browser's remote site is on sslip.io", () => {
    const android = "Mozilla/5.0 (Linux; Android 14; A059) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36"
    const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131 Safari/537.36"
    assertEquals(onPhone(android, 5), true)
    assertEquals(onPhone(mac, 0), false)
    assertEquals(onPhone(mac, 5), true) // an iPad asking for the desktop site
    assertEquals(pageWay("127.18.40.7", onPhone(android, 5)), "remote access")
    assertEquals(pageWay("127.0.0.1", onPhone(mac, 0)), "same machine")
    assertEquals(pageWay("3f9a2c.165-245-157-45.sslip.io", false), "remote access")
    assertEquals(pageWay("192.168.1.40", true), "LAN")
    assertEquals(pageWay("robot.example.com", false), null)
})

Deno.test("the streams' ICE pair: Chrome's selected pair by its transport, Firefox's `selected`, relay wins", () => {
    const candidates = [
        { id: "L1", type: "local-candidate", candidateType: "host" },
        { id: "R1", type: "remote-candidate", candidateType: "host", address: "192.168.1.5" },
        { id: "R2", type: "remote-candidate", candidateType: "srflx", address: "73.12.4.9" },
    ]
    const chrome = [...candidates, { id: "T", type: "transport", selectedCandidatePairId: "P2" }, { id: "P1", type: "candidate-pair", localCandidateId: "L1", remoteCandidateId: "R1", nominated: true, state: "succeeded" }, { id: "P2", type: "candidate-pair", localCandidateId: "L1", remoteCandidateId: "R2" }]
    assertEquals(icePath(chrome), { way: "internet", address: "73.12.4.9", type: "srflx" })
    const firefox = [...candidates, { id: "P1", type: "candidate-pair", localCandidateId: "L1", remoteCandidateId: "R1", selected: true }]
    assertEquals(icePath(firefox), { way: "LAN", address: "192.168.1.5", type: "host" })
    const relayed = [{ id: "L", type: "local-candidate", candidateType: "relay" }, { id: "R", type: "remote-candidate", candidateType: "host", address: "10.0.0.2" }, { id: "P", type: "candidate-pair", localCandidateId: "L", remoteCandidateId: "R", selected: true }]
    assertEquals(icePath(relayed)?.way, "relay")
    assertEquals(icePath(candidates), null)
})

Deno.test("the page's steps: navigation timing, then the first discovery, ICE and offer requests (later ones are reconnects)", () => {
    const steps = pageSteps({ responseStart: 40, domContentLoadedEventEnd: 300 }, [
        { name: "http://h:5555/apps/dim-controller/assets/index.js", startTime: 50, responseEnd: 90 },
        { name: "http://h:5555/gateways/desktop/management/gateways/zenoh?app=dim-controller", startTime: 320, responseEnd: 360 },
        { name: "http://h:5555/zenoh-gateway/offer", startTime: 9000, responseEnd: 9100 },
        { name: "http://h:5555/zenoh-gateway/ice", startTime: 365, responseEnd: 400 },
        { name: "http://h:5555/zenoh-gateway/offer", startTime: 1500, responseEnd: 2600 },
    ])
    assertEquals(steps, { firstByte: 40, domReady: 300, discovered: 360, ice: 400, offerSent: 1500, answered: 2600 })
    assertEquals(pageSteps(undefined, []), { firstByte: undefined, domReady: undefined, discovered: undefined, ice: undefined, offerSent: undefined, answered: undefined })
})
