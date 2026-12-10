import Foundation
import Compression

/// Zero-dependency in-memory ZIP archive builder (RFC 1951 raw Deflate via Apple Compression + IEEE CRC-32).
/// Produces 100% standard ZIP archives compatible with Microsoft Word, WPS Office, Pages, and macOS QuickLook.
final class MiniZipWriter {
    private struct Entry {
        let nameData: Data
        let crc32: UInt32
        let compressedSize: UInt32
        let uncompressedSize: UInt32
        let method: UInt16
        let localHeaderOffset: UInt32
    }

    private var buffer = Data()
    private var entries: [Entry] = []

    private static let crcTable: [UInt32] = {
        (0..<256).map { i -> UInt32 in
            var c = UInt32(i)
            for _ in 0..<8 {
                c = (c & 1) != 0 ? (0xEDB88320 ^ (c >> 1)) : (c >> 1)
            }
            return c
        }
    }()

    private static func crc32(_ data: Data) -> UInt32 {
        var crc: UInt32 = 0xFFFFFFFF
        data.withUnsafeBytes { raw in
            guard let ptr = raw.bindMemory(to: UInt8.self).baseAddress else { return }
            for i in 0..<data.count {
                let idx = Int((crc ^ UInt32(ptr[i])) & 0xFF)
                crc = crcTable[idx] ^ (crc >> 8)
            }
        }
        return crc ^ 0xFFFFFFFF
    }

    private static func deflateRaw(_ data: Data) -> Data? {
        guard !data.isEmpty else { return Data() }
        // Allocate slightly larger buffer for worst-case incompressible data
        let dstCapacity = max(data.count + 64, Int(Double(data.count) * 1.1) + 64)
        var dst = Data(count: dstCapacity)
        let encodedSize: Int = data.withUnsafeBytes { srcRaw in
            dst.withUnsafeMutableBytes { dstRaw in
                guard let srcPtr = srcRaw.bindMemory(to: UInt8.self).baseAddress,
                      let dstPtr = dstRaw.bindMemory(to: UInt8.self).baseAddress else {
                    return 0
                }
                return compression_encode_buffer(
                    dstPtr,
                    dstCapacity,
                    srcPtr,
                    data.count,
                    nil,
                    COMPRESSION_ZLIB
                )
            }
        }
        guard encodedSize > 0 else { return nil }
        dst.count = encodedSize
        return dst
    }

    func addFile(path: String, text: String) {
        addFile(path: path, data: Data(text.utf8), compress: true)
    }

    func addFile(path: String, data: Data, compress: Bool = true) {
        let nameData = Data(path.utf8)
        let crc = Self.crc32(data)
        let uncompressedSize = UInt32(data.count)

        var method: UInt16 = 0 // Stored
        var payload = data
        if compress, !data.isEmpty, let deflated = Self.deflateRaw(data), deflated.count < data.count {
            method = 8 // Deflate
            payload = deflated
        }

        let offset = UInt32(buffer.count)
        let compressedSize = UInt32(payload.count)

        // Local File Header
        appendUInt32(0x04034B50)
        appendUInt16(20) // version needed to extract (2.0)
        appendUInt16(0x0800) // UTF-8 filename flag
        appendUInt16(method)
        appendUInt16(0) // mod time
        appendUInt16(0x5421) // mod date (2022-01-01)
        appendUInt32(crc)
        appendUInt32(compressedSize)
        appendUInt32(uncompressedSize)
        appendUInt16(UInt16(nameData.count))
        appendUInt16(0) // extra length
        buffer.append(nameData)
        buffer.append(payload)

        entries.append(Entry(
            nameData: nameData,
            crc32: crc,
            compressedSize: compressedSize,
            uncompressedSize: uncompressedSize,
            method: method,
            localHeaderOffset: offset
        ))
    }

    func finalize() -> Data {
        let cdOffset = UInt32(buffer.count)

        for e in entries {
            // Central Directory Header
            appendUInt32(0x02014B50)
            appendUInt16(20) // version made by
            appendUInt16(20) // version needed
            appendUInt16(0x0800) // UTF-8 flag
            appendUInt16(e.method)
            appendUInt16(0)
            appendUInt16(0x5421)
            appendUInt32(e.crc32)
            appendUInt32(e.compressedSize)
            appendUInt32(e.uncompressedSize)
            appendUInt16(UInt16(e.nameData.count))
            appendUInt16(0) // extra
            appendUInt16(0) // comment
            appendUInt16(0) // disk start
            appendUInt16(0) // internal attrs
            appendUInt32(0) // external attrs
            appendUInt32(e.localHeaderOffset)
            buffer.append(e.nameData)
        }

        let cdSize = UInt32(buffer.count) - cdOffset

        // End of Central Directory Record
        appendUInt32(0x06054B50)
        appendUInt16(0) // disk number
        appendUInt16(0) // start disk
        appendUInt16(UInt16(entries.count))
        appendUInt16(UInt16(entries.count))
        appendUInt32(cdSize)
        appendUInt32(cdOffset)
        appendUInt16(0) // comment length

        return buffer
    }

    private func appendUInt16(_ v: UInt16) {
        var le = v.littleEndian
        withUnsafeBytes(of: &le) { buffer.append(contentsOf: $0) }
    }

    private func appendUInt32(_ v: UInt32) {
        var le = v.littleEndian
        withUnsafeBytes(of: &le) { buffer.append(contentsOf: $0) }
    }
}
