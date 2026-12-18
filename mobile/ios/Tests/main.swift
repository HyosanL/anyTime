import Foundation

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
