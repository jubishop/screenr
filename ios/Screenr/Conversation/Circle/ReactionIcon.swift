import ScreenrKit
import SwiftUI

// A reaction as a plain icon, outlined, or filled in with its features cut
// out. Love and Like are SF Symbols. SF Symbols has none for the other five,
// so those faces are drawn here, in its symbols' weight.
struct ReactionIcon: View {
  nonisolated enum Look: Hashable {
    case outlined
    case filled
  }

  let kind: ReactionKind
  let look: Look
  // The point size of a symbol beside it.
  let size: CGFloat

  var body: some View {
    switch kind {
    case .like: symbol("hand.thumbsup")
    case .care, .haha, .wow, .sad, .angry:
      FaceShape(kind: kind, look: look)
        .frame(width: size * 1.15, height: size * 1.15)
    case .love, .unknown: symbol("heart")
    }
  }

  private func symbol(_ name: String) -> some View {
    Image(systemName: name)
      .symbolVariant(look == .filled ? .fill : .none)
      .font(.system(size: size))
  }
}

// One of the five drawn faces, scaled to its frame.
private nonisolated struct FaceShape: Shape {
  let kind: ReactionKind
  let look: ReactionIcon.Look

  func path(in rect: CGRect) -> Path {
    guard let drawing = Self.drawings[kind]?[look] else { return Path() }
    let scale = min(rect.width, rect.height) / Face.side
    return drawing.applying(
      CGAffineTransform(translationX: rect.minX, y: rect.minY).scaledBy(x: scale, y: scale)
    )
  }

  // Each face is worked out once.
  private static let drawings: [ReactionKind: [ReactionIcon.Look: Path]] = {
    var drawings: [ReactionKind: [ReactionIcon.Look: Path]] = [:]
    for kind in [ReactionKind.care, .haha, .wow, .sad, .angry] {
      let face = Face(kind)
      drawings[kind] = [.outlined: face.outlined, .filled: face.filled]
    }
    return drawings
  }()
}

// A face on a square grid: a round head, its lines and solid features, and
// for Care, the heart it holds.
private nonisolated struct Face {
  static let side: CGFloat = 24

  private static let line = StrokeStyle(lineWidth: 1.7, lineCap: .round, lineJoin: .round)
  private static let head = Path(ellipseIn: CGRect(x: 2.5, y: 2.5, width: 19, height: 19))

  private var lines = Path()
  private var solids = Path()
  private var heart: Path?

  init(_ kind: ReactionKind) {
    switch kind {
    case .care:
      // Eyes closed in a smile.
      arch(from: 6.7, to: 10.1, y: 10.3, height: -2.6)
      arch(from: 13.9, to: 17.3, y: 10.3, height: -2.6)
      arch(from: 7.8, to: 14.4, y: 14.2, height: 3.2)
      heart = Self.heart(in: CGRect(x: 13.6, y: 13.3, width: 9.8, height: 9.2))
    case .haha:
      // Eyes squeezed shut over a wide open mouth.
      bend((6.9, 7.7), (9.7, 9.4), (6.9, 11.1))
      bend((17.1, 7.7), (14.3, 9.4), (17.1, 11.1))
      solids.move(to: CGPoint(x: 6.8, y: 13.3))
      solids.addLine(to: CGPoint(x: 17.2, y: 13.3))
      solids.addArc(
        center: CGPoint(x: 12, y: 13.3),
        radius: 5.2,
        startAngle: .zero,
        endAngle: .degrees(180),
        clockwise: false
      )
      solids.closeSubpath()
    case .wow:
      eyes(y: 9.1)
      solids.addEllipse(in: CGRect(x: 9.7, y: 12.7, width: 4.6, height: 5.9))
    case .sad:
      eyes(y: 9.6)
      arch(from: 8.5, to: 14.7, y: 16.9, height: -3)
      // A tear.
      solids.move(to: CGPoint(x: 16.9, y: 11.7))
      solids.addQuadCurve(to: CGPoint(x: 18.7, y: 14.9), control: CGPoint(x: 18.6, y: 13.6))
      solids.addArc(
        center: CGPoint(x: 16.9, y: 14.9),
        radius: 1.8,
        startAngle: .zero,
        endAngle: .degrees(180),
        clockwise: false
      )
      solids.addQuadCurve(to: CGPoint(x: 16.9, y: 11.7), control: CGPoint(x: 15.2, y: 13.6))
      solids.closeSubpath()
    case .angry:
      // Brows drawn down over the eyes.
      bend((6.5, 7.6), (8.3, 8.6), (10.1, 9.6))
      bend((17.5, 7.6), (15.7, 8.6), (13.9, 9.6))
      eyes(y: 11.5)
      arch(from: 8.6, to: 15.4, y: 17, height: -2.8)
    default: break
    }
  }

  var outlined: Path {
    let face = Self.head.strokedPath(Self.line)
      .union(lines.strokedPath(Self.line))
      .union(solids)
    return holding(heart, face)
  }

  var filled: Path {
    let face = Self.head.subtracting(lines.strokedPath(Self.line).union(solids))
    return holding(heart, face)
  }

  // The face with the heart in front of it, and a gap around the heart.
  private func holding(_ heart: Path?, _ face: Path) -> Path {
    guard let heart else { return face }
    let gap = heart.union(heart.strokedPath(StrokeStyle(lineWidth: 3)))
    return face.subtracting(gap).union(heart)
  }

  private mutating func eyes(y: CGFloat) {
    for x in [8.7, 15.3] {
      solids.addEllipse(in: CGRect(x: x - 1.25, y: y - 1.25, width: 2.5, height: 2.5))
    }
  }

  // A curved line between two points at one height, which rises `height`
  // below them, or above for a negative one.
  private mutating func arch(from start: CGFloat, to end: CGFloat, y: CGFloat, height: CGFloat) {
    lines.move(to: CGPoint(x: start, y: y))
    lines.addQuadCurve(
      to: CGPoint(x: end, y: y),
      control: CGPoint(x: (start + end) / 2, y: y + height * 1.5)
    )
  }

  private mutating func bend(
    _ start: (x: CGFloat, y: CGFloat),
    _ corner: (x: CGFloat, y: CGFloat),
    _ end: (x: CGFloat, y: CGFloat)
  ) {
    lines.move(to: CGPoint(x: start.x, y: start.y))
    lines.addLine(to: CGPoint(x: corner.x, y: corner.y))
    lines.addLine(to: CGPoint(x: end.x, y: end.y))
  }

  private static func heart(in box: CGRect) -> Path {
    func at(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
      CGPoint(x: box.minX + x * box.width, y: box.minY + y * box.height)
    }
    var path = Path()
    path.move(to: at(0.5, 1))
    path.addCurve(to: at(0, 0.3), control1: at(0.18, 0.76), control2: at(0, 0.55))
    path.addCurve(to: at(0.5, 0.18), control1: at(0, -0.05), control2: at(0.38, -0.1))
    path.addCurve(to: at(1, 0.3), control1: at(0.62, -0.1), control2: at(1, -0.05))
    path.addCurve(to: at(0.5, 1), control1: at(1, 0.55), control2: at(0.82, 0.76))
    path.closeSubpath()
    return path
  }
}
