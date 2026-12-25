// Один запрос по stdin — один снимок геометрии, от передних
// окон к задним. Заголовки, имена приложений и содержимое окон не нужны.
import CoreGraphics
import Foundation

struct Window: Encodable {
    let id: CGWindowID
    let x, y, width, height: CGFloat
    let normal: Bool
}

let host = getppid()
// При ⌘⇧4 прямоугольник выделения и его границы появляются на максимальном
// уровне. Эти временные слои не перекрывают опору под аватаром.
let selectionLevel = Int(CGWindowLevelForKey(.maximumWindow))
// В автоматической проверке отдаём только явно заданные окна стенда.
// В интерактивном режиме включаем и внешние окна, и пробное окно.
let includeExternal = CommandLine.arguments.contains("--include-external")
let fixture = CommandLine.arguments.dropFirst().filter { $0 != "--include-external" }
let allowed = Set(fixture.compactMap { CGWindowID($0) })

func windows() -> [Window]? {
    guard let list = CGWindowListCopyWindowInfo(
        [.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID
    ) as? [[String: Any]] else { return nil }

    return list.compactMap { info in
        guard let id = info[kCGWindowNumber as String] as? CGWindowID,
              let pid = info[kCGWindowOwnerPID as String] as? pid_t,
              pid == host ? allowed.contains(id) : (fixture.isEmpty || includeExternal),
              let layer = info[kCGWindowLayer as String] as? Int, layer >= 0,
              layer != selectionLevel,
              let alpha = info[kCGWindowAlpha as String] as? Double, alpha > 0,
              let bounds = info[kCGWindowBounds as String] as? [String: Any],
              let frame = CGRect(dictionaryRepresentation: bounds as CFDictionary),
              !frame.isEmpty else { return nil }

        // Верхние слои могут закрывать край, но на них не садимся.
        return Window(id: id, x: frame.minX, y: frame.minY,
                      width: frame.width, height: frame.height, normal: layer == 0)
    }
}

let encoder = JSONEncoder()
while readLine() != nil {
    autoreleasepool {
        let data = (try? encoder.encode(windows())) ?? Data("null".utf8)
        FileHandle.standardOutput.write(data + Data([10]))
    }
}
