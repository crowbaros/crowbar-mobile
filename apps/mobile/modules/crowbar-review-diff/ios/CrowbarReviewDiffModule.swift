import ExpoModulesCore
import UIKit

public final class CrowbarReviewDiffModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CrowbarReviewDiff")

    Function("openDiff") { (rows: String) -> String in DiffStore.shared.open(rows) }

    Function("paintDiff") { (id: String, spans: [Int]) in DiffStore.shared.paint(id, spans) }

    Function("closeDiff") { (id: String) in DiffStore.shared.close(id) }

    OnDestroy { DiffStore.shared.clear() }

    View(CrowbarReviewDiffView.self) {
      Events(
        "onVisible", "onPlace", "onToggleFile", "onRetry", "onCopyLines", "onCopyPath", "onCopyDiff")
      Prop("files") { (view: CrowbarReviewDiffView, value: [DiffFileRecord]) in
        view.files = value.map(DiffFile.init)
      }
      Prop("colors") { (view: CrowbarReviewDiffView, value: DiffColorsRecord) in
        view.colors = DiffColors(value)
      }
      Prop("start") { (view: CrowbarReviewDiffView, value: DiffPlaceRecord?) in
        view.start = value.map { DiffPlace(key: $0.key, row: $0.row, offset: CGFloat($0.offset)) }
      }
      Prop("jump") { (view: CrowbarReviewDiffView, value: DiffJumpRecord?) in
        view.jump = value.map { DiffJump(key: $0.key, id: $0.id) }
      }
      Prop("footnote") { (view: CrowbarReviewDiffView, value: String) in view.footnote = value }
      Prop("bottomInset") { (view: CrowbarReviewDiffView, value: Double) in
        view.bottomInset = CGFloat(value)
      }
      OnViewDidUpdateProps { (view: CrowbarReviewDiffView) in view.sync() }
    }
  }
}

struct DiffFileRecord: Record {
  @Field var key = ""
  @Field var name = ""
  @Field var folder = ""
  @Field var icon = ""
  @Field var kind = ""
  @Field var tone = ""
  @Field var document: String?
  @Field var copyDiff: String?
  @Field var added: Int?
  @Field var deleted: Int?
  @Field var counts: String?
  @Field var note: String?
  @Field var action: String?
  @Field var folded = false
}

struct DiffPlaceRecord: Record {
  @Field var key = ""
  @Field var row = -1
  @Field var offset = 0.0
}

struct DiffJumpRecord: Record {
  @Field var key = ""
  @Field var id = 0
}

struct DiffColorsRecord: Record {
  @Field var canvas: UIColor?
  @Field var surface: UIColor?
  @Field var pressed: UIColor?
  @Field var primary: UIColor?
  @Field var muted: UIColor?
  @Field var border: UIColor?
  @Field var accent: UIColor?
  @Field var selected: UIColor?
  @Field var added: UIColor?
  @Field var deleted: UIColor?
  @Field var addedLine: UIColor?
  @Field var deletedLine: UIColor?
  @Field var addedWord: UIColor?
  @Field var deletedWord: UIColor?
  @Field var syntax: [UIColor] = []
}
