import SwiftUI
import AppKit

// =====================================================================
// Genie Control — a menu-bar app that toggles the Agent-Native Runtime
// stack (OpenClaw gateway, backend, web shell, tunnel) without typing.
// It is a thin shell over tools/genie-control/genie-control.sh, which
// holds all the real start/stop/status logic.
// =====================================================================

let kServices = ["gateway", "backend", "shell", "tunnel"]
let kLabels: [String: String] = [
  "gateway": "OpenClaw 게이트웨이",
  "backend": "백엔드 (orchestrator)",
  "shell": "웹 셸",
  "tunnel": "터널 (휴대폰용)",
]

final class Stack: ObservableObject {
  @Published var status: [String: String] = [:]
  @Published var busy: Set<String> = []

  private let scriptPath = "\(NSHomeDirectory())/agent-native-runtime/tools/genie-control/genie-control.sh"
  private let logDir = "\(NSHomeDirectory())/agent-native-runtime/.genie-control/logs"

  var coreUp: Bool { status["gateway"] == "up" && status["backend"] == "up" }
  func isUp(_ svc: String) -> Bool { status[svc] == "up" }

  /// Run the control script and return stdout (trimmed).
  @discardableResult
  private func run(_ args: [String]) -> String {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/bin/bash")
    p.arguments = [scriptPath] + args
    let out = Pipe()
    p.standardOutput = out
    p.standardError = Pipe()
    do { try p.run(); p.waitUntilExit() } catch { return "" }
    let data = out.fileHandleForReading.readDataToEndOfFile()
    return String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
  }

  /// Read status synchronously (svc → "up"/"down"); no dispatch.
  private func readStatus() -> [String: String] {
    let line = run(["status"]) // e.g. "gateway:up backend:down shell:up tunnel:down"
    var next: [String: String] = [:]
    for tok in line.split(separator: " ") {
      let kv = tok.split(separator: ":", maxSplits: 1)
      if kv.count == 2 { next[String(kv[0])] = String(kv[1]) }
    }
    return next
  }

  func refresh() {
    let next = readStatus()
    DispatchQueue.main.async { if !next.isEmpty { self.status = next } }
  }

  func toggle(_ svc: String) {
    perform([isUp(svc) ? "stop" : "start", svc], targets: [svc: isUp(svc) ? "down" : "up"])
  }
  func startAll() {
    var t: [String: String] = [:]
    for s in ["gateway", "backend", "shell"] where !isUp(s) { t[s] = "up" }
    if t.isEmpty { refresh(); return }   // already running → no needless 🟡
    perform(["start-all"], targets: t)
  }
  func stopAll() {
    var t: [String: String] = [:]
    for s in kServices where isUp(s) { t[s] = "down" }
    if t.isEmpty { refresh(); return }
    perform(["stop-all"], targets: t)
  }

  /// Run the action, then poll until each touched service reaches its target
  /// state — keeping it 🟡 only while it is genuinely changing, and flipping it
  /// to its final color the moment it arrives.
  private func perform(_ args: [String], targets: [String: String]) {
    let svcs = Set(targets.keys)
    DispatchQueue.main.async { self.busy.formUnion(svcs) }
    DispatchQueue.global(qos: .userInitiated).async {
      self.run(args)
      var remaining = targets
      for _ in 0..<12 {                       // ~9.6s max
        Thread.sleep(forTimeInterval: 0.8)
        let st = self.readStatus()
        remaining = remaining.filter { st[$0.key] != $0.value }
        let done = svcs.subtracting(remaining.keys)
        DispatchQueue.main.async {
          if !st.isEmpty { self.status = st }
          self.busy.subtract(done)
        }
        if remaining.isEmpty { break }
      }
      DispatchQueue.main.async { self.busy.subtract(svcs) }
    }
  }

  func tunnelURL() -> String { run(["tunnel-url"]) }

  func copyTunnelURL() {
    let url = tunnelURL()
    guard !url.isEmpty else { return }
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(url, forType: .string)
  }

  func openWebApp() { NSWorkspace.shared.open(URL(string: "http://localhost:5173")!) }
  func openLogs() { NSWorkspace.shared.open(URL(fileURLWithPath: logDir)) }
}

struct MenuContent: View {
  @ObservedObject var model: Stack

  var body: some View {
    Text("Genie Control")
    Divider()

    ForEach(kServices, id: \.self) { svc in
      Button {
        model.toggle(svc)
      } label: {
        let on = model.isUp(svc)
        let dot = model.busy.contains(svc) ? "🟡" : (on ? "🟢" : "⚪️")
        Text("\(dot)  \(kLabels[svc] ?? svc) — \(on ? "끄기" : "켜기")")
      }
      .disabled(model.busy.contains(svc))
    }

    Divider()
    Button("전체 켜기 (게이트웨이·백엔드·셸)") { model.startAll() }
    Button("전체 끄기") { model.stopAll() }

    Divider()
    Button("웹 앱 열기  ↗") { model.openWebApp() }
    Button("터널 URL 복사") { model.copyTunnelURL() }
      .disabled(!model.isUp("tunnel"))
    Button("로그 폴더 열기") { model.openLogs() }

    Divider()
    Button("새로고침") { model.refresh() }
    Button("종료") { NSApplication.shared.terminate(nil) }
  }
}

@main
struct GenieControlApp: App {
  @StateObject private var model = Stack()
  // Poll status on a timer so the dots stay live.
  private let timer = Timer.publish(every: 3, on: .main, in: .common).autoconnect()

  var body: some Scene {
    MenuBarExtra {
      MenuContent(model: model)
        .onReceive(timer) { _ in model.refresh() }
        .onAppear { model.refresh() }
    } label: {
      Image(systemName: model.coreUp ? "sparkles" : "moon.zzz")
    }
    .menuBarExtraStyle(.menu)
  }
}
