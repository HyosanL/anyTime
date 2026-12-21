import Foundation

var cues = CueGate()
precondition(cues.accept(.select, now: 0))
precondition(!cues.accept(.select, now: 119))
precondition(cues.accept(.select, now: 120))
precondition(!cues.accept(.confirm, now: 160))
precondition(cues.accept(.confirm, now: 200))
precondition(!cues.accept(.confirm, now: 599))
precondition(cues.accept(.confirm, now: 600))
precondition(cues.accept(.reject, now: 700))
precondition(!cues.accept(.reject, now: 720))

var days = OwnerDays()
var calls = 0
for selected in [0, 2, 0, 2, 1] {
    if days.read(selected, now: 1000 + calls, minute: 12) == nil {
        calls += 1
        let number = selected == 0 ? 1 : selected
        let editor = EditableDay(table: "one", day: number, items: [])
        let plan = try Today(access: .owner, isToday: number == 1, sharing: false, editor: editor,
                             day: number, minute: 540) { [] }!
        days.put(plan, now: 1000 + calls, minute: 12)
    }
}
precondition(calls == 2)
precondition(days.read(2, now: 61000, minute: 12) != nil)
precondition(days.read(2, now: 61001, minute: 12) == nil)
let trial = try Today(access: .owner, sharing: false, editor: EditableDay(table: "one", day: 1, items: []),
                      day: 1, minute: 540) { [] }!
days.put(trial, now: 70000, minute: 13)
precondition(days.read(1, now: 70001, minute: 14) == nil)
days.put(trial, now: 80000, minute: 15)
let publicDay = try Today(access: .sharedPrimary, day: 1, minute: 540) { [] }!
days.put(publicDay, now: 80001, minute: 15)
precondition(days.read(1, now: 80002, minute: 15) == nil)

let rows = try JSONDecoder().decode([Block].self, from: Data(contentsOf: URL(fileURLWithPath: "../fixtures/today.json")))
func at(_ minute: Int, _ day: Int = 1) -> Today {
    try! Today(access: .owner, day: day, minute: minute) { rows }!
}
precondition(at(539).next?.startMin == 540)
precondition(at(540).current?.startMin == 540)
precondition(at(590).current == nil && at(590).next?.startMin == 660)
precondition(at(600).gaps == [590..<660])
precondition(at(710).current?.startMin == 710)
precondition(at(760).current == nil && at(760).next == nil)
precondition(at(550, 7).rows.isEmpty)
precondition(hm(540) == "09:00")
for scope: Access? in [nil, .denied] {
    let denied = try Today(access: scope, day: 1, minute: 550) { fatalError("read") }
    precondition(denied == nil)
}
let shared = try Today(access: .sharedPrimary, day: 1, minute: 550) { rows }
precondition(shared?.rows.count == 3)
do {
    _ = try Today(access: .owner, day: 1, minute: 550) { rows + rows }
    fatalError("overlap")
} catch ScheduleError.invalid {}

let other = try Today(access: .sharedPrimary, isToday: false, sharing: true, day: 1, minute: 550) { rows }
precondition(other?.current == nil && other?.next == nil && other?.sharing == nil)
let mine = try Today(access: .owner, sharing: false, day: 1, minute: 550) { rows }
precondition(mine?.sharing == false)

let custom = CustomClass(id: "row", version: "v1", title: "실습", room: "", startMin: 540, endMin: 590)
let editor = EditableDay(table: "primary", day: 1, items: [custom])
let change = try editor.change(custom, draft: ClassDraft(title: "독서", room: "", start: "9:00", end: "24:00"))
precondition(change["startMin"] as? Int == 540 && change["endMin"] as? Int == 1440)
precondition(change["version"] as? String == "v1" && change["operation"] as? String == "update")
let deletion = try editor.change(custom, draft: nil)
precondition(deletion["operation"] as? String == "delete" && deletion["title"] == nil)
let peer = try Today(access: .sharedPrimary, editor: editor, day: 1, minute: 550) { rows }
precondition(peer?.editor == nil)
for text in ["24:01", "-1:00", "09:60", "12:00"] {
    let invalid = ClassDraft(title: "실습", room: "", start: text, end: "12:00")
    precondition((try? editor.change(nil, draft: invalid)) == nil)
}

let libraryJSON = #"{"items":[{"id":"p","title":"공지","detail":"실습","attachments":1}]}"#
let page = try JSONDecoder().decode(LibraryPage.self, from: Data(libraryJSON.utf8))
precondition(page.items.first?.detail == "실습" && page.items.first?.attachments == 1)
precondition(validPublication("실습", "synthetic"))
precondition(!validPublication("  ", "synthetic"))
precondition(!validPublication("실습", "short"))
let sectionJSON = #"{"table":"mine","items":[{"id":"sky_2026_1_2","title":"실습","course":{"courseCode":"sky","year":2026,"term":1,"sectionNo":2}}]}"#
let sections = try JSONDecoder().decode(LibraryPage.self, from: Data(sectionJSON.utf8))
precondition(sections.table == "mine" && sections.items.first?.course?.sectionNo == 2)
let proof = String(repeating: "A", count: 32)
precondition(validInput("sample", "synthetic", "synthetic", proof, join: false))
precondition(!validInput("sample", "synthetic", "different", proof, join: true))
precondition(!validInput("sample", "synthetic", "synthetic", "bad", join: false))
let monday = ISO8601DateFormatter().date(from: "2026-01-05T00:00:00Z")!
let scheduled = try Today(access: .owner, editor: editor, day: 1, minute: 540) { rows }
let local = DayCopy(scheduled!, now: monday, timesOnly: false)!
var pageBudget = PageBudget()
precondition((0..<30).filter { _ in pageBudget.take() }.count == 3)
precondition(local.nextDisplay(after: monday) == monday.addingTimeInterval(60))
precondition(local.nextDisplay(after: monday.addingTimeInterval(15 * 3600 - 1)) == monday.addingTimeInterval(15 * 3600))
precondition(local.nextDisplay(after: monday.addingTimeInterval(15 * 3600)) == nil)
let hours = DayCopy(scheduled!, now: monday, timesOnly: true)!
precondition(local.at(monday)?.current?.subject == scheduled?.current?.subject)
precondition(local.at(monday)?.editor == nil && local.at(monday)!.rows.allSatisfy { $0.room.isEmpty })
precondition(hours.rows.allSatisfy { $0.subject == nil })
precondition(DayCopy(peer!, now: monday, timesOnly: false) == nil)
precondition(hours.at(monday.addingTimeInterval(-1)) == nil)
precondition(hours.changes(after: monday).first == monday.addingTimeInterval(50 * 60))
precondition(hours.at(monday.addingTimeInterval(15 * 3600)) == nil)
let alarm = scheduled?.reminder(lead: 10, now: monday)
precondition(alarm?.fire == monday.addingTimeInterval(110 * 60))
precondition(peer?.reminder(lead: 10, now: monday) == nil)
precondition(scheduled?.reminder(lead: 10, now: monday.addingTimeInterval(110 * 60)) == nil)
