// The rule for overlapping reads, written by hand as a model. It has the contracts of world.ts, one provider and two
// reads. It contains none of the library's code, so it can check the rule and not what `src` does.
module overlap {
  // run.mjs puts the name of a planted mistake here.
  pure val MISTAKE = "none"

  type Read = { phase: str, asked: str, picked: str, named: str }

  pure val READS = Set(1, 2)
  pure val CONTRACTS = Set("base", "moved", "rerouted", "swapped")
  pure val idle: Read = { phase: "idle", asked: "", picked: "", named: "" }

  pure def route(c: str): str = if (c == "rerouted") "/hourly" else "/rain"
  // The field that a read made now, alone, would take. "" is a tie between two known IDs.
  pure def fieldNow(c: str, first: bool, second: bool): str =
    if (c == "moved") "wet"
    else if (c != "swapped") "rain"
    else if (first and second) ""
    else if (first) "wet"
    else "rain"
  pure def teachesFirst(c: str, f: str): bool = not(c == "swapped" and f == "rain")

  var live: str // What the server has.
  var held: str // The last contract that arrived.
  var usable: bool // Whether the session lets a new read send with it.
  var outdated: bool // Whether it has to be downloaded again. Kept apart from `usable`, which a mistake can change.
  var download: { running: bool, carries: str }
  var knows: { first: bool, second: bool }
  var reads: int -> Read
  var published: int
  var bad: str

  action init = all {
    live' = "base",
    held' = "",
    usable' = false,
    outdated' = false,
    download' = { running: false, carries: "" },
    knows' = { first: false, second: false },
    reads' = READS.mapBy(_ => idle),
    published' = 0,
    bad' = "none",
  }

  // A read that an arriving contract has woken goes on before anything else can happen, as in JavaScript.
  val woken = READS.filter(r => Set("send", "settle").contains(reads.get(r).phase))

  action publish(c: str): bool = all {
    woken.size() == 0, published < 2, live != c,
    live' = c,
    published' = published + 1,
    held' = held, outdated' = outdated, usable' = usable, download' = download,
    knows' = knows, reads' = reads, bad' = bad,
  }

  // The host reads an old reply of its own.
  action teach: bool = all {
    woken.size() == 0, not(knows.first),
    knows' = knows.with("first", true),
    live' = live, outdated' = outdated, held' = held, usable' = usable, download' = download, reads' = reads,
    published' = published, bad' = bad,
  }

  action start(r: int): bool = all {
    woken.size() == 0, reads.get(r).phase == "idle",
    reads' = reads.setBy(r, x => x.with("phase", if (usable) "send" else "download")),
    download' = if (usable or download.running) download else { running: true, carries: "" },
    live' = live, outdated' = outdated, held' = held, usable' = usable,
    knows' = knows, published' = published, bad' = bad,
  }

  action send(r: int): bool = {
    val f = fieldNow(held, knows.first, knows.second)
    all {
      reads.get(r).phase == "send",
      reads' = reads.set(r, if (f == "") idle.with("phase", "refused")
        else { phase: "sent", asked: held, picked: f, named: "" }),
      bad' = if (outdated) "sent with a contract that must be downloaded again" else bad,
      live' = live, outdated' = outdated, held' = held, usable' = usable,
      download' = download, knows' = knows, published' = published,
    }
  }

  action serverGivesContract: bool = all {
    woken.size() == 0, download.running, download.carries == "",
    download' = download.with("carries", live),
    live' = live, outdated' = outdated, held' = held, usable' = usable, knows' = knows,
    reads' = reads, published' = published, bad' = bad,
  }

  pure def wake(x: Read): Read =
    if (x.phase == "download") x.with("phase", "send")
    else if (x.phase == "refresh") x.with("phase", "settle")
    else x

  action contractArrives: bool = all {
    woken.size() == 0, download.carries != "",
    held' = download.carries,
    usable' = true,
    outdated' = false,
    download' = { running: false, carries: "" },
    reads' = reads.keys().mapBy(r => wake(reads.get(r))),
    live' = live, knows' = knows, published' = published, bad' = bad,
  }

  action downloadFails: bool = all {
    woken.size() == 0, download.running,
    usable' = if (MISTAKE == "a failed download leaves the old contract usable") held != "" else false,
    download' = { running: false, carries: "" },
    reads' = reads.keys().mapBy(r =>
      if (Set("download", "refresh").contains(reads.get(r).phase)) reads.get(r).with("phase", "failed")
      else reads.get(r)
    ),
    outdated' = true,
    bad' = bad, live' = live, held' = held, knows' = knows, published' = published,
  }

  action serverAnswers(r: int): bool = all {
    woken.size() == 0, reads.get(r).phase == "sent",
    reads' = reads.setBy(r, x => { ...x, phase: "answered", named: live }),
    live' = live, outdated' = outdated, held' = held, usable' = usable, download' = download,
    knows' = knows, published' = published, bad' = bad,
  }

  action replyArrives(r: int): bool = {
    val x = reads.get(r)
    val news = x.named != x.asked and x.named != held
    all {
      woken.size() == 0, x.phase == "answered",
      reads' = reads.set(r, x.with("phase", if (news) "refresh" else "settle")),
      usable' = if (news and MISTAKE != "reads keep using a contract known to be old") false else usable,
      outdated' = (news or outdated),
      download' = if (news and not(download.running)) { running: true, carries: "" } else download,
      bad' = bad, live' = live, held' = held, knows' = knows, published' = published,
    }
  }

  // The rule. The contract and IDs held now must lead to the request that was sent.
  action settle(r: int): bool = {
    val x = reads.get(r)
    val now = fieldNow(held, knows.first, knows.second)
    val sameRequest = x.named == held and route(held) == route(x.asked) and now != ""
    val accepted = if (MISTAKE == "a late reply is read with the contract it was asked for" and x.named == x.asked) true
      else if (MISTAKE == "a changed request is not noticed") x.named == held and now != ""
      else if (MISTAKE == "IDs learned during the wait are ignored" and held == x.asked) x.named == held
      else sameRequest
    val taken = if (MISTAKE == "a late reply is read with the contract it was asked for" and x.named == x.asked)
      x.picked
      else if (MISTAKE == "IDs learned during the wait are ignored" and held == x.asked) x.picked
      else now
    all {
      x.phase == "settle",
      reads' = reads.set(r, x.with("phase", if (accepted) "value" else "stale")),
      knows' = if (not(accepted)) knows
        else if (teachesFirst(x.named, taken)) knows.with("first", true)
        else knows.with("second", true),
      bad' = if (accepted and x.named != held) "a value from a contract that the session replaced"
        else if (accepted and route(held) != route(x.asked)) "a value for a request that the contract would not make"
        else if (accepted and taken != now) "a value that a read alone would not give"
        else if (not(accepted) and sameRequest) "a needless refusal"
        else bad,
      live' = live, outdated' = outdated, held' = held, usable' = usable, download' = download, published' = published,
    }
  }

  action step = {
    nondet r = READS.oneOf()
    nondet c = CONTRACTS.oneOf()
    any {
      publish(c), teach, start(r), send(r), serverGivesContract, contractArrives, downloadFails,
      serverAnswers(r), replyArrives(r), settle(r),
    }
  }

  val safe = bad == "none"
  // Two controls, which must fail: both states are reachable.
  val neverTwoValues = READS.exists(r => reads.get(r).phase != "value")
  val neverFollows = READS.forall(r => reads.get(r).phase != "value" or reads.get(r).named == reads.get(r).asked)
}
