import Foundation

var sample = SoloSummary()
sample.ready(810000)
sample.record(.auth, ok: true, ms: 2000)
sample.record(.file, ok: false, ms: 10)
sample.record(.push, ok: true, ms: 3)
let now = SoloSummary.end - 1
precondition(sample.take(now: now, last: now - 59, build: 1) == nil)
precondition(sample.take(now: now, last: now + 1, build: 1) == nil)
precondition(sample.take(now: now, last: 0, build: 1001) == nil)
precondition(sample.take(now: SoloSummary.end, last: 0, build: 1) == nil)
let data = sample.take(now: now, last: now - 60, build: 1)!
precondition(data.count <= 1024)
let body = try JSONSerialization.jsonObject(with: data) as! [String: Any]
precondition(Set(body.keys) == ["app", "os", "build", "metrics"])
let metrics = body["metrics"] as! [String: Int]
precondition(metrics == ["launch": 1, "readyMs": 600000, "authOk": 1, "pushOk": 1, "fileFail": 1,
                         "apiOk": 2, "apiFail": 1, "apiMs": 671, "errors": 1, "slow": 1])
precondition(sample.take(now: now, last: 0, build: 1) == nil)
