import CryptoKit
import Foundation
import Security
import WebKit

struct SSHHostProfile: Codable {
    var id: String
    var alias: String
    var hostName: String
    var user: String
    var port: Int
    var identityFile: String?
    var proxyJump: String?
    var defaultPath: String
    var pinnedDirs: [String]
    var source: String // "ssh_config" | "custom"
    var hasKeychainPassword: Bool?
}

struct SSHDirEntry {
    let name: String
    let path: String
    let isDir: Bool
    let mtime: Int
}

/// Manages OpenSSH ControlMaster multiplexed connections, ~/.ssh/config discovery,
/// custom host profiles, macOS Keychain passwords (via ephemeral SSH_ASKPASS),
/// remote directory browsing, conflict-safe atomic writes, and cached remote images.
final class SSHManager {
    static let shared = SSHManager()

    private let lock = NSLock()
    private let configStoreURL: URL
    private let imageCacheDir: URL
    private let keychainService = "com.youngzhi.7note.ssh"

    private struct StoredMeta: Codable {
        var customHosts: [SSHHostProfile] = []
        var overrides: [String: HostOverride] = [:]
    }

    private struct HostOverride: Codable {
        var defaultPath: String?
        var pinnedDirs: [String]?
    }

    private init() {
        let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        let dir = appSupport.appendingPathComponent("7note", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        self.configStoreURL = dir.appendingPathComponent("ssh_hosts.json")

        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first!
        self.imageCacheDir = caches.appendingPathComponent("7note/remote_media", isDirectory: true)
        try? FileManager.default.createDirectory(at: imageCacheDir, withIntermediateDirectories: true)
    }

    // MARK: - Host List & Persistence

    private func loadStoredMeta() -> StoredMeta {
        guard let data = try? Data(contentsOf: configStoreURL),
              let meta = try? JSONDecoder().decode(StoredMeta.self, from: data) else {
            return StoredMeta()
        }
        return meta
    }

    private func saveStoredMeta(_ meta: StoredMeta) {
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        if let data = try? enc.encode(meta) {
            try? data.write(to: configStoreURL, options: .atomic)
        }
    }

    func listHosts() -> [[String: Any]] {
        lock.lock()
        let meta = loadStoredMeta()
        lock.unlock()

        var combined: [SSHHostProfile] = []
        let parsed = parseSSHConfig()
        for var h in parsed {
            if let ov = meta.overrides[h.id] {
                if let dp = ov.defaultPath, !dp.isEmpty { h.defaultPath = dp }
                if let pins = ov.pinnedDirs { h.pinnedDirs = pins }
            }
            h.hasKeychainPassword = loadKeychainPassword(hostId: h.id) != nil
            combined.append(h)
        }

        for var c in meta.customHosts {
            c.hasKeychainPassword = loadKeychainPassword(hostId: c.id) != nil
            combined.append(c)
        }

        return combined.map { h in
            [
                "id": h.id,
                "alias": h.alias,
                "hostName": h.hostName,
                "user": h.user,
                "port": h.port,
                "identityFile": h.identityFile ?? "",
                "proxyJump": h.proxyJump ?? "",
                "defaultPath": h.defaultPath,
                "pinnedDirs": h.pinnedDirs,
                "source": h.source,
                "hasKeychainPassword": h.hasKeychainPassword ?? false,
                "connected": isConnected(hostId: h.id),
            ]
        }
    }

    func findHost(id: String) -> SSHHostProfile? {
        lock.lock()
        let meta = loadStoredMeta()
        lock.unlock()

        if let c = meta.customHosts.first(where: { $0.id == id }) {
            return c
        }
        if var p = parseSSHConfig().first(where: { $0.id == id }) {
            if let ov = meta.overrides[p.id] {
                if let dp = ov.defaultPath, !dp.isEmpty { p.defaultPath = dp }
                if let pins = ov.pinnedDirs { p.pinnedDirs = pins }
            }
            return p
        }
        return nil
    }

    func saveCustomHost(_ dict: [String: Any]) -> SSHHostProfile {
        let rawId = (dict["id"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        let id = (rawId != nil && !rawId!.isEmpty) ? rawId! : "custom_\(UUID().uuidString.prefix(8))"
        let alias = ((dict["alias"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let hostName = ((dict["hostName"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let user = ((dict["user"] as? String) ?? NSUserName()).trimmingCharacters(in: .whitespacesAndNewlines)
        let port = (dict["port"] as? Int) ?? Int((dict["port"] as? String) ?? "") ?? 22
        let identityFile = ((dict["identityFile"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let proxyJump = ((dict["proxyJump"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let defaultPathRaw = ((dict["defaultPath"] as? String) ?? "~").trimmingCharacters(in: .whitespacesAndNewlines)
        let defaultPath = defaultPathRaw.isEmpty ? "~" : defaultPathRaw

        let profile = SSHHostProfile(
            id: id,
            alias: alias.isEmpty ? hostName : alias,
            hostName: hostName,
            user: user.isEmpty ? NSUserName() : user,
            port: port > 0 ? port : 22,
            identityFile: identityFile.isEmpty ? nil : identityFile,
            proxyJump: proxyJump.isEmpty ? nil : proxyJump,
            defaultPath: defaultPath,
            pinnedDirs: [defaultPath],
            source: "custom",
            hasKeychainPassword: nil
        )

        lock.lock()
        var meta = loadStoredMeta()
        if let idx = meta.customHosts.firstIndex(where: { $0.id == id }) {
            var updated = profile
            updated.pinnedDirs = meta.customHosts[idx].pinnedDirs
            meta.customHosts[idx] = updated
        } else {
            meta.customHosts.append(profile)
        }
        saveStoredMeta(meta)
        lock.unlock()

        if let password = dict["password"] as? String, !password.isEmpty {
            saveKeychainPassword(hostId: id, password: password)
        }
        return profile
    }

    func removeCustomHost(id: String) {
        disconnect(hostId: id)
        deleteKeychainPassword(hostId: id)
        lock.lock()
        var meta = loadStoredMeta()
        meta.customHosts.removeAll { $0.id == id }
        meta.overrides.removeValue(forKey: id)
        saveStoredMeta(meta)
        lock.unlock()
    }

    func togglePinnedDir(hostId: String, dirPath: String) -> [String] {
        lock.lock()
        defer { lock.unlock() }
        var meta = loadStoredMeta()
        if let idx = meta.customHosts.firstIndex(where: { $0.id == hostId }) {
            var pins = meta.customHosts[idx].pinnedDirs
            if let existing = pins.firstIndex(of: dirPath) {
                pins.remove(at: existing)
            } else {
                pins.append(dirPath)
            }
            meta.customHosts[idx].pinnedDirs = pins
            saveStoredMeta(meta)
            return pins
        } else {
            var ov = meta.overrides[hostId] ?? HostOverride()
            var pins = ov.pinnedDirs ?? ["~"]
            if let existing = pins.firstIndex(of: dirPath) {
                pins.remove(at: existing)
            } else {
                pins.append(dirPath)
            }
            ov.pinnedDirs = pins
            meta.overrides[hostId] = ov
            saveStoredMeta(meta)
            return pins
        }
    }

    // MARK: - ~/.ssh/config Parser

    private func parseSSHConfig() -> [SSHHostProfile] {
        let cfgURL = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".ssh/config")
        guard let raw = try? String(contentsOf: cfgURL, encoding: .utf8) else { return [] }

        var results: [SSHHostProfile] = []
        var currentAliases: [String] = []
        var hostName: String?
        var user: String?
        var port: Int?
        var identityFile: String?
        var proxyJump: String?

        func flush() {
            for alias in currentAliases {
                if alias.contains("*") || alias.contains("?") || alias.hasPrefix("!") { continue }
                let id = "cfg_\(alias)"
                if results.contains(where: { $0.id == id }) { continue }
                results.append(SSHHostProfile(
                    id: id,
                    alias: alias,
                    hostName: hostName ?? alias,
                    user: user ?? "",
                    port: port ?? 22,
                    identityFile: identityFile,
                    proxyJump: proxyJump,
                    defaultPath: "~",
                    pinnedDirs: ["~"],
                    source: "ssh_config",
                    hasKeychainPassword: nil
                ))
            }
        }

        for rawLine in raw.components(separatedBy: .newlines) {
            let line = rawLine.trimmingCharacters(in: .whitespaces)
            if line.isEmpty || line.hasPrefix("#") { continue }
            let parts = line.split(maxSplits: 1, whereSeparator: { $0 == " " || $0 == "\t" || $0 == "=" })
            guard parts.count == 2 else { continue }
            let key = parts[0].lowercased()
            let val = parts[1].trimmingCharacters(in: .whitespaces)
            switch key {
            case "host":
                flush()
                currentAliases = val.split(whereSeparator: { $0 == " " || $0 == "\t" }).map(String.init)
                hostName = nil; user = nil; port = nil; identityFile = nil; proxyJump = nil
            case "hostname":
                hostName = val
            case "user":
                user = val
            case "port":
                port = Int(val)
            case "identityfile":
                identityFile = val
            case "proxyjump":
                proxyJump = val
            default:
                break
            }
        }
        flush()
        return results
    }

    // MARK: - Keychain Password Management

    func saveKeychainPassword(hostId: String, password: String) {
        guard let data = password.data(using: .utf8) else { return }
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: hostId,
        ]
        SecItemDelete(query as CFDictionary)
        var addQuery = query
        addQuery[kSecValueData as String] = data
        SecItemAdd(addQuery as CFDictionary, nil)
    }

    func loadKeychainPassword(hostId: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: hostId,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        guard status == errSecSuccess, let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    func deleteKeychainPassword(hostId: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: hostId,
        ]
        SecItemDelete(query as CFDictionary)
    }

    // MARK: - ControlMaster Connection Pool

    private func socketPath(for hostId: String) -> String {
        let digest = SHA256.hash(data: Data(hostId.utf8))
        let short = digest.prefix(8).map { String(format: "%02x", $0) }.joined()
        return "/tmp/7n_ssh_\(short)"
    }

    private func targetSpec(for host: SSHHostProfile) -> (args: [String], destination: String) {
        if host.source == "ssh_config" {
            return ([], host.alias)
        }
        var args: [String] = ["-p", String(host.port)]
        if let key = host.identityFile, !key.isEmpty {
            let expanded = (key as NSString).expandingTildeInPath
            args.append(contentsOf: ["-i", expanded])
        }
        if let jump = host.proxyJump, !jump.isEmpty {
            args.append(contentsOf: ["-J", jump])
        }
        let dest = host.user.isEmpty ? host.hostName : "\(host.user)@\(host.hostName)"
        return (args, dest)
    }

    func isConnected(hostId: String) -> Bool {
        let sock = socketPath(for: hostId)
        guard FileManager.default.fileExists(atPath: sock) else { return false }
        let res = runProcess(
            executable: "/usr/bin/ssh",
            arguments: ["-O", "check", "-o", "ControlPath=\(sock)", "placeholder"],
            timeout: 3
        )
        return res.exitCode == 0
    }

    func connect(hostId: String, password: String? = nil, saveToKeychain: Bool = false) -> [String: Any] {
        guard let host = findHost(id: hostId) else {
            return ["connected": false, "error": "未找到该 SSH 主机配置"]
        }

        if isConnected(hostId: hostId) {
            let home = resolveHome(hostId: hostId) ?? ""
            return ["connected": true, "homeDir": home]
        }

        let sock = socketPath(for: hostId)
        try? FileManager.default.removeItem(atPath: sock)

        let effectivePassword = (password?.isEmpty == false) ? password : loadKeychainPassword(hostId: hostId)
        let (hostArgs, destination) = targetSpec(for: host)

        var args: [String] = [
            "-M", "-N", "-f",
            "-o", "ControlMaster=yes",
            "-o", "ControlPath=\(sock)",
            "-o", "ControlPersist=10m",
            "-o", "ServerAliveInterval=30",
            "-o", "ServerAliveCountMax=3",
            "-o", "ConnectTimeout=10",
            "-o", "StrictHostKeyChecking=accept-new",
            "-o", "NumberOfPasswordPrompts=1",
        ]

        var env = ProcessInfo.processInfo.environment
        var askPassURL: URL?

        if let pw = effectivePassword, !pw.isEmpty {
            let scriptURL = FileManager.default.temporaryDirectory.appendingPathComponent("7n_ask_\(UUID().uuidString).sh")
            let script = "#!/bin/sh\nprintf '%s\\n' \"$SEVENNOTE_SSH_PW\"\n"
            try? script.write(to: scriptURL, atomically: true, encoding: .utf8)
            try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: scriptURL.path)
            askPassURL = scriptURL
            env["SSH_ASKPASS"] = scriptURL.path
            env["SSH_ASKPASS_REQUIRE"] = "force"
            env["DISPLAY"] = env["DISPLAY"] ?? ":0"
            env["SEVENNOTE_SSH_PW"] = pw
        } else {
            args.append(contentsOf: ["-o", "BatchMode=yes"])
        }

        args.append(contentsOf: hostArgs)
        args.append(destination)

        let res = runProcess(executable: "/usr/bin/ssh", arguments: args, environment: env, timeout: 15)
        if let u = askPassURL {
            try? FileManager.default.removeItem(at: u)
        }

        if res.exitCode == 0 {
            if let pw = password, !pw.isEmpty, saveToKeychain {
                saveKeychainPassword(hostId: hostId, password: pw)
            }
            let home = resolveHome(hostId: hostId) ?? ""
            return ["connected": true, "homeDir": home]
        }

        let errStr = res.stderr.trimmingCharacters(in: .whitespacesAndNewlines)
        let lower = errStr.lowercased()
        let needsPw = lower.contains("permission denied") || lower.contains("authentication") || lower.contains("passphrase")
        return [
            "connected": false,
            "needsPassword": needsPw,
            "error": errStr.isEmpty ? "SSH 连接失败（退出码 \(res.exitCode)）" : errStr,
        ]
    }

    func disconnect(hostId: String) {
        let sock = socketPath(for: hostId)
        guard FileManager.default.fileExists(atPath: sock) else { return }
        _ = runProcess(
            executable: "/usr/bin/ssh",
            arguments: ["-O", "exit", "-o", "ControlPath=\(sock)", "placeholder"],
            timeout: 3
        )
        try? FileManager.default.removeItem(atPath: sock)
    }

    func disconnectAll() {
        let tmp = URL(fileURLWithPath: "/tmp")
        guard let items = try? FileManager.default.contentsOfDirectory(atPath: tmp.path) else { return }
        for item in items where item.hasPrefix("7n_ssh_") {
            let sock = tmp.appendingPathComponent(item).path
            _ = runProcess(executable: "/usr/bin/ssh", arguments: ["-O", "exit", "-o", "ControlPath=\(sock)", "placeholder"], timeout: 2)
            try? FileManager.default.removeItem(atPath: sock)
        }
    }

    // MARK: - Remote Shell Execution over Multiplexed Socket

    private func runRemoteCommand(
        hostId: String,
        remoteShell: String,
        stdinData: Data? = nil,
        timeout: TimeInterval = 12
    ) -> ProcessResult {
        let sock = socketPath(for: hostId)
        guard FileManager.default.fileExists(atPath: sock) else {
            return ProcessResult(exitCode: 255, stdoutData: Data(), stderr: "未连接到远程主机")
        }
        return runProcess(
            executable: "/usr/bin/ssh",
            arguments: [
                "-o", "ControlPath=\(sock)",
                "-o", "ControlMaster=no",
                "-o", "BatchMode=yes",
                "-o", "ConnectTimeout=8",
                "placeholder",
                remoteShell,
            ],
            stdinData: stdinData,
            timeout: timeout
        )
    }

    private func shQuote(_ s: String) -> String {
        "'" + s.replacingOccurrences(of: "'", with: "'\\''") + "'"
    }

    func resolveHome(hostId: String) -> String? {
        let res = runRemoteCommand(hostId: hostId, remoteShell: "printf '%s' \"$HOME\"", timeout: 6)
        guard res.exitCode == 0 else { return nil }
        let out = res.stdout.trimmingCharacters(in: .whitespacesAndNewlines)
        return out.isEmpty ? nil : out
    }

    /// Lists only subdirectories and Markdown files (.md/.markdown/.mdown/.mkd) in remotePath.
    func listDirectory(hostId: String, remotePath: String) -> [String: Any] {
        let rawPath = remotePath.isEmpty ? "~" : remotePath
        let expandedExpr: String
        if rawPath == "~" {
            expandedExpr = "\"$HOME\""
        } else if rawPath.hasPrefix("~/") {
            let sub = String(rawPath.dropFirst(2))
            expandedExpr = "\"$HOME\"/\(shQuote(sub))"
        } else {
            expandedExpr = shQuote(rawPath)
        }

        let cmd = """
        DIR=\(expandedExpr)
        if [ ! -d "$DIR" ]; then echo "__ERR__NOT_DIR"; exit 1; fi
        REALDIR=$(cd "$DIR" 2>/dev/null && pwd)
        printf '__DIR__\\t%s\\n' "$REALDIR"
        for f in "$REALDIR"/*; do
          [ -e "$f" ] || continue
          name="${f##*/}"
          case "$name" in
            node_modules|__pycache__|.git|.venv|venv|dist|build) continue ;;
          esac
          if [ -d "$f" ]; then
            printf 'D\\t%s\\t%s\\t0\\n' "$name" "$f"
          elif [ -f "$f" ]; then
            case "$name" in
              *.md|*.markdown|*.mdown|*.mkd|*.MD)
                mt=$(stat -c %Y -- "$f" 2>/dev/null || stat -f %m -- "$f" 2>/dev/null || echo 0)
                printf 'F\\t%s\\t%s\\t%s\\n' "$name" "$f" "$mt"
                ;;
            esac
          fi
        done
        """

        let res = runRemoteCommand(hostId: hostId, remoteShell: cmd, timeout: 10)
        guard res.exitCode == 0 else {
            return ["ok": false, "error": res.stderr.isEmpty ? "无法读取远程目录" : res.stderr]
        }

        var resolvedDir = rawPath
        var dirs: [[String: Any]] = []
        var files: [[String: Any]] = []

        for line in res.stdout.components(separatedBy: .newlines) where !line.isEmpty {
            let cols = line.components(separatedBy: "\t")
            if cols.count >= 2 && cols[0] == "__DIR__" {
                resolvedDir = cols[1]
            } else if cols.count >= 4 {
                let kind = cols[0]
                let name = cols[1]
                let path = cols[2]
                let mtime = Int(cols[3]) ?? 0
                let item: [String: Any] = [
                    "name": name,
                    "path": path,
                    "isDir": kind == "D",
                    "mtime": mtime,
                ]
                if kind == "D" { dirs.append(item) } else { files.append(item) }
            }
        }

        dirs.sort { (($0["name"] as? String) ?? "").localizedStandardCompare(($1["name"] as? String) ?? "") == .orderedAscending }
        files.sort { (($0["name"] as? String) ?? "").localizedStandardCompare(($1["name"] as? String) ?? "") == .orderedAscending }

        return [
            "ok": true,
            "path": resolvedDir,
            "entries": dirs + files,
        ]
    }

    func readRemoteFile(hostId: String, remotePath: String) -> [String: Any] {
        let q = shQuote(remotePath)
        let marker = "__7NOTE_CONTENT_START__"
        let cmd = """
        p=\(q)
        if [ ! -f "$p" ]; then echo "__ERR__NOT_FOUND"; exit 1; fi
        mt=$(stat -c %Y -- "$p" 2>/dev/null || stat -f %m -- "$p" 2>/dev/null || echo 0)
        printf '%s\\n%s\\n' "$mt" "\(marker)"
        cat -- "$p"
        """
        let res = runRemoteCommand(hostId: hostId, remoteShell: cmd, timeout: 12)
        guard res.exitCode == 0 else {
            return ["ok": false, "error": res.stderr.isEmpty ? "无法读取远程文件" : res.stderr]
        }

        let markerSeq = "\n\(marker)\n"
        guard let range = res.stdout.range(of: markerSeq) else {
            return ["ok": false, "error": "远程响应格式异常"]
        }
        let mtimeStr = String(res.stdout[..<range.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
        let content = String(res.stdout[range.upperBound...])
        let mtime = Int(mtimeStr) ?? 0
        let title = URL(fileURLWithPath: remotePath).lastPathComponent

        return [
            "ok": true,
            "content": content,
            "mtime": mtime,
            "title": title,
            "remotePath": remotePath,
        ]
    }

    func statRemoteFile(hostId: String, remotePath: String) -> [String: Any] {
        let q = shQuote(remotePath)
        let cmd = "p=\(q); if [ ! -f \"$p\" ]; then echo -1; else (stat -c %Y -- \"$p\" 2>/dev/null || stat -f %m -- \"$p\" 2>/dev/null || echo 0); fi"
        let res = runRemoteCommand(hostId: hostId, remoteShell: cmd, timeout: 6)
        guard res.exitCode == 0 else {
            return ["ok": false, "disconnected": true]
        }
        let mt = Int(res.stdout.trimmingCharacters(in: .whitespacesAndNewlines)) ?? -1
        return ["ok": mt >= 0, "mtime": mt]
    }

    /// Writes UTF-8 Markdown atomically to remotePath; checks mtime first unless force == true.
    func writeRemoteFile(hostId: String, remotePath: String, content: String, expectedMtime: Int?, force: Bool) -> [String: Any] {
        if !force, let expected = expectedMtime, expected > 0 {
            let st = statRemoteFile(hostId: hostId, remotePath: remotePath)
            if let cur = st["mtime"] as? Int, cur > 0, cur != expected {
                return [
                    "saved": false,
                    "conflict": true,
                    "remoteMtime": cur,
                ]
            }
        }

        let q = shQuote(remotePath)
        let cmd = """
        p=\(q)
        tmp="${p}.7note.tmp.$$"
        cat > "$tmp" && mv -f "$tmp" "$p" && (stat -c %Y -- "$p" 2>/dev/null || stat -f %m -- "$p" 2>/dev/null || echo 0)
        """
        let res = runRemoteCommand(hostId: hostId, remoteShell: cmd, stdinData: Data(content.utf8), timeout: 15)
        guard res.exitCode == 0 else {
            return ["saved": false, "error": res.stderr.isEmpty ? "远程写入失败" : res.stderr]
        }
        let newMtime = Int(res.stdout.trimmingCharacters(in: .whitespacesAndNewlines)) ?? 0
        return ["saved": true, "mtime": newMtime]
    }

    func createRemoteFile(hostId: String, dirPath: String, fileName: String) -> [String: Any] {
        let cleanName = fileName.hasSuffix(".md") ? fileName : "\(fileName).md"
        let fullPath = (dirPath as NSString).appendingPathComponent(cleanName)
        let q = shQuote(fullPath)
        let cmd = """
        p=\(q)
        if [ -e "$p" ]; then echo "__EXISTS__"; exit 2; fi
        : > "$p" && (stat -c %Y -- "$p" 2>/dev/null || stat -f %m -- "$p" 2>/dev/null || echo 0)
        """
        let res = runRemoteCommand(hostId: hostId, remoteShell: cmd, timeout: 8)
        if res.exitCode == 2 {
            return ["ok": false, "error": "同名文件已存在"]
        }
        guard res.exitCode == 0 else {
            return ["ok": false, "error": res.stderr.isEmpty ? "无法创建远程文件" : res.stderr]
        }
        let mtime = Int(res.stdout.trimmingCharacters(in: .whitespacesAndNewlines)) ?? 0
        return ["ok": true, "remotePath": fullPath, "title": cleanName, "mtime": mtime]
    }

    // MARK: - Remote Image Fetch & Cache (for remoteimg://, PDF, and DOCX)

    func fetchRemoteImageData(hostId: String, remotePath: String) -> (data: Data, ext: String)? {
        let ext = URL(fileURLWithPath: remotePath).pathExtension.lowercased()
        let allowedExts: Set<String> = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"]
        guard allowedExts.contains(ext) else { return nil }

        let key = SHA256.hash(data: Data("\(hostId):\(remotePath)".utf8)).map { String(format: "%02x", $0) }.joined()
        let cacheURL = imageCacheDir.appendingPathComponent("\(key).\(ext)")
        if let cached = try? Data(contentsOf: cacheURL), !cached.isEmpty {
            try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: cacheURL.path)
            return (cached, ext)
        }

        let q = shQuote(remotePath)
        let res = runRemoteCommand(hostId: hostId, remoteShell: "cat -- \(q)", timeout: 12)
        guard res.exitCode == 0, !res.stdoutData.isEmpty else { return nil }
        try? res.stdoutData.write(to: cacheURL, options: .atomic)
        DispatchQueue.global(qos: .utility).async { [weak self] in
            self?.trimImageCacheIfNeeded(maxBytes: 50 * 1024 * 1024)
        }
        return (res.stdoutData, ext)
    }

    private func trimImageCacheIfNeeded(maxBytes: Int) {
        let fm = FileManager.default
        let keys: [URLResourceKey] = [.fileSizeKey, .contentModificationDateKey]
        guard let urls = try? fm.contentsOfDirectory(at: imageCacheDir, includingPropertiesForKeys: keys, options: .skipsHiddenFiles) else {
            return
        }
        var items: [(url: URL, size: Int, date: Date)] = []
        var total = 0
        for u in urls {
            guard let rv = try? u.resourceValues(forKeys: Set(keys)),
                  let sz = rv.fileSize else { continue }
            total += sz
            items.append((u, sz, rv.contentModificationDate ?? .distantPast))
        }
        guard total > maxBytes else { return }
        items.sort { $0.date < $1.date }
        for item in items {
            if total <= maxBytes { break }
            try? fm.removeItem(at: item.url)
            total -= item.size
        }
    }

    // MARK: - Subprocess Helper

    private struct ProcessResult {
        let exitCode: Int32
        let stdoutData: Data
        let stderr: String
        var stdout: String { String(data: stdoutData, encoding: .utf8) ?? "" }
    }

    private func runProcess(
        executable: String,
        arguments: [String],
        environment: [String: String]? = nil,
        stdinData: Data? = nil,
        timeout: TimeInterval = 12
    ) -> ProcessResult {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: executable)
        proc.arguments = arguments
        if let env = environment {
            proc.environment = env
        }

        let outPipe = Pipe()
        let errPipe = Pipe()
        proc.standardOutput = outPipe
        proc.standardError = errPipe

        var inPipe: Pipe?
        if stdinData != nil {
            let p = Pipe()
            proc.standardInput = p
            inPipe = p
        }

        var outData = Data()
        var errData = Data()
        let group = DispatchGroup()

        do {
            try proc.run()
        } catch {
            return ProcessResult(exitCode: -1, stdoutData: Data(), stderr: error.localizedDescription)
        }

        if let data = stdinData, let p = inPipe {
            DispatchQueue.global(qos: .userInitiated).async {
                p.fileHandleForWriting.write(data)
                try? p.fileHandleForWriting.close()
            }
        }

        group.enter()
        DispatchQueue.global(qos: .userInitiated).async {
            outData = outPipe.fileHandleForReading.readDataToEndOfFile()
            group.leave()
        }

        group.enter()
        DispatchQueue.global(qos: .userInitiated).async {
            errData = errPipe.fileHandleForReading.readDataToEndOfFile()
            group.leave()
        }

        let waitRes = group.wait(timeout: .now() + timeout)
        if waitRes == .timedOut {
            proc.terminate()
            return ProcessResult(exitCode: 124, stdoutData: outData, stderr: "SSH 操作超时")
        }
        proc.waitUntilExit()
        let errStr = String(data: errData, encoding: .utf8) ?? ""
        return ProcessResult(exitCode: proc.terminationStatus, stdoutData: outData, stderr: errStr)
    }
}

/// Serves remote SSH images over `remoteimg://file?host=<id>&path=<encodedPath>` with local disk caching.
final class RemoteImageSchemeHandler: NSObject, WKURLSchemeHandler {
    private static let mimeMap: [String: String] = [
        "png": "image/png",
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "gif": "image/gif",
        "webp": "image/webp",
        "svg": "image/svg+xml",
        "bmp": "image/bmp",
        "avif": "image/avif",
    ]

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let reqURL = urlSchemeTask.request.url,
              let comps = URLComponents(url: reqURL, resolvingAgainstBaseURL: false),
              let hostId = comps.queryItems?.first(where: { $0.name == "host" })?.value,
              let path = comps.queryItems?.first(where: { $0.name == "path" })?.value else {
            urlSchemeTask.didFailWithError(URLError(.badURL))
            return
        }

        DispatchQueue.global(qos: .userInitiated).async {
            guard let fetched = SSHManager.shared.fetchRemoteImageData(hostId: hostId, remotePath: path),
                  let mime = Self.mimeMap[fetched.ext] else {
                DispatchQueue.main.async {
                    urlSchemeTask.didFailWithError(URLError(.fileDoesNotExist))
                }
                return
            }
            let resp = URLResponse(
                url: reqURL,
                mimeType: mime,
                expectedContentLength: fetched.data.count,
                textEncodingName: nil
            )
            DispatchQueue.main.async {
                urlSchemeTask.didReceive(resp)
                urlSchemeTask.didReceive(fetched.data)
                urlSchemeTask.didFinish()
            }
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}
}
