import ExpoModulesCore
import UIKit

public final class CrowbarNativeUIModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CrowbarNativeUI")

    AsyncFunction("prepareSearchField") { (placeholderColor: UIColor) in
      SearchFieldSetup.shared.apply(placeholderColor)
    }.runOnQueue(.main)

    // The person can copy something else while this waits for the main queue, or right after it.
    AsyncFunction("copyText") { (text: String, expectedChanges: Int?) -> Int? in
      if let expectedChanges, expectedChanges != UIPasteboard.general.changeCount { return nil }
      UIPasteboard.general.string = text
      return UIPasteboard.general.changeCount
    }.runOnQueue(.main)

    // Counts every change by any app, and unlike reading the text it asks nobody for permission.
    Function("clipboardChanges") { UIPasteboard.general.changeCount }

    OnCreate { SharedImageFile.removeAll() }

    OnDestroy { CrowbarImageStore.shared.clear() }

    AsyncFunction("openImage") { (base64: String) -> [String: Any]? in
      CrowbarImageStore.shared.open(base64: base64).map {
        ["id": $0.id, "thumbnail": $0.thumbnailBytes, "original": $0.original?.count ?? 0]
      }
    }.runOnQueue(CrowbarImageStore.shared.queue)

    Function("dropImageOriginal") { (id: String) in CrowbarImageStore.shared.dropOriginal(id) }

    Function("releaseImage") { (id: String) in CrowbarImageStore.shared.release(id) }

    View(CrowbarSymbolView.self) {
      ViewName("Symbol")
      Prop("name") { (view: CrowbarSymbolView, value: String) in view.name = value }
      Prop("size") { (view: CrowbarSymbolView, value: Double) in view.size = CGFloat(value) }
      Prop("weight") { (view: CrowbarSymbolView, value: String) in view.weight = value }
      Prop("color") { (view: CrowbarSymbolView, value: UIColor) in view.color = value }
      Prop("rotation") { (view: CrowbarSymbolView, value: Double?) in
        view.rotation = CGFloat(value ?? 0)
      }
    }

    View(CrowbarShimmerView.self) {
      ViewName("Shimmer")
      Prop("active") { (view: CrowbarShimmerView, value: Bool) in view.active = value }
    }

    View(CrowbarSelectionMenuView.self) {
      ViewName("SelectionMenu")
      Events("onSelect", "onQuote")
      Prop("title") { (view: CrowbarSelectionMenuView, value: String) in view.title = value }
      Prop("quoteTitle") { (view: CrowbarSelectionMenuView, value: String) in
        view.quoteTitle = value
      }
    }

    View(CrowbarEdgeFadeView.self) {
      ViewName("EdgeFade")
    }

    View(CrowbarTextPaneView.self) {
      ViewName("TextPane")
      Events("onPosition")
      Prop("textColor") { (view: CrowbarTextPaneView, value: UIColor) in view.textColor = value }
      Prop("monospaced") { (view: CrowbarTextPaneView, value: Bool) in view.monospaced = value }
      Prop("fontSize") { (view: CrowbarTextPaneView, value: Double) in
        view.fontSize = CGFloat(value)
      }
      Prop("live") { (view: CrowbarTextPaneView, value: Bool) in view.live = value }
      Prop("startAtEnd") { (view: CrowbarTextPaneView, value: Bool) in view.startAtEnd = value }
      Prop("initialOffset") { (view: CrowbarTextPaneView, value: Double) in
        view.initialOffset = CGFloat(value)
      }
      Prop("bottomInset") { (view: CrowbarTextPaneView, value: Double) in
        view.bottomInset = CGFloat(value)
      }
      Prop("text") { (view: CrowbarTextPaneView, value: String) in view.text = value }
      AsyncFunction("scrollToEnd") { (view: CrowbarTextPaneView) in
        view.scrollToEnd(animated: true)
      }
    }

    View(CrowbarSegmentedControlView.self) {
      ViewName("SegmentedControl")
      Events("onSelectionChange")
      Prop("labels") { (view: CrowbarSegmentedControlView, value: [String]) in view.labels = value }
      Prop("selectedIndex") { (view: CrowbarSegmentedControlView, value: Int) in
        view.selectedIndex = value
      }
      Prop("trackColor") { (view: CrowbarSegmentedControlView, value: UIColor) in
        view.trackColor = value
      }
      Prop("selectedColor") { (view: CrowbarSegmentedControlView, value: UIColor) in
        view.selectedColor = value
      }
      Prop("textColor") { (view: CrowbarSegmentedControlView, value: UIColor) in
        view.textColor = value
      }
      Prop("mutedColor") { (view: CrowbarSegmentedControlView, value: UIColor) in
        view.mutedColor = value
      }
      Prop("appearance") { (view: CrowbarSegmentedControlView, value: String) in
        view.appearance = value
      }
      Prop("disabled") { (view: CrowbarSegmentedControlView, value: Bool) in
        view.disabled = value
      }
    }

    View(CrowbarSplitContainerView.self) {
      ViewName("SplitContainer")
      Prop("compactContent") { (view: CrowbarSplitContainerView, value: Bool) in
        view.compactContent = value
      }
    }

    View(CrowbarMenuButtonView.self) {
      ViewName("MenuButton")
      Events("onSelect")
      Prop("menuTitle") { (view: CrowbarMenuButtonView, value: String?) in
        view.menuTitle = value ?? ""
      }
      Prop("items") { (view: CrowbarMenuButtonView, value: [[String: Any]]) in
        view.items = value
      }
      Prop("appearance") { (view: CrowbarMenuButtonView, value: String) in
        view.appearance = value
      }
      Prop("disabled") { (view: CrowbarMenuButtonView, value: Bool) in
        view.disabled = value
      }
      Prop("heading") { (view: CrowbarMenuButtonView, value: Bool) in view.heading = value }
      Prop("accessibilityLabelText") { (view: CrowbarMenuButtonView, value: String?) in
        view.accessibilityLabelText = value ?? ""
      }
    }

    View(CrowbarSwipeRowView.self) {
      ViewName("SwipeRow")
      Events("onAction", "onMenuSelect")
      Prop("actions") { (view: CrowbarSwipeRowView, value: [SwipeRowAction]) in
        view.actions = value
      }
      Prop("menuItems") { (view: CrowbarSwipeRowView, value: [[String: Any]]) in
        view.menuItems = value
      }
      Prop("previewColor") { (view: CrowbarSwipeRowView, value: UIColor) in
        view.previewColor = value
      }
      Prop("appearance") { (view: CrowbarSwipeRowView, value: String) in
        view.appearance = value
      }
      Prop("disabled") { (view: CrowbarSwipeRowView, value: Bool) in
        view.disabled = value
      }
    }

    View(CrowbarImageThumbnailView.self) {
      ViewName("ImageThumbnail")
      Prop("imageId") { (view: CrowbarImageThumbnailView, value: String?) in view.imageId = value }
      Prop("source") { (view: CrowbarImageThumbnailView, value: String) in view.source = value }
      Prop("maxCrop") { (view: CrowbarImageThumbnailView, value: Double) in
        view.maxCrop = CGFloat(value)
      }
      Prop("cornerRadius") { (view: CrowbarImageThumbnailView, value: Double) in
        view.cornerRadius = CGFloat(value)
      }
    }

    View(CrowbarImageViewerView.self) {
      ViewName("ImageViewer")
      Events("onPageChange", "onRetry", "onDismiss")
      Prop("pages") { (view: CrowbarImageViewerView, value: [ImageViewerPage]) in
        view.pages = value
      }
      Prop("startIndex") { (view: CrowbarImageViewerView, value: Int) in view.startIndex = value }
      Prop("open") { (view: CrowbarImageViewerView, value: Bool) in view.open = value }
      OnViewDidUpdateProps { (view: CrowbarImageViewerView) in view.sync() }
    }

    View(CrowbarComposerCapsuleView.self) {
      ViewName("ComposerCapsule")
      Prop("form") { (view: CrowbarComposerCapsuleView, value: String) in view.form = value }
      Prop("crossedWidth") { (view: CrowbarComposerCapsuleView, value: Double) in
        view.crossedWidth = CGFloat(value)
      }
      Prop("crossedPart") { (view: CrowbarComposerCapsuleView, value: Int) in
        view.crossedPart = value
      }
      Prop("outlineColor") { (view: CrowbarComposerCapsuleView, value: UIColor) in
        view.outlineColor = value
      }
      Prop("outlineRadius") { (view: CrowbarComposerCapsuleView, value: Double) in
        view.outlineRadius = CGFloat(value)
      }
    }

    View(CrowbarComposerActionView.self) {
      ViewName("ComposerAction")
      Events("onAct", "onMenuSelect")
      Prop("action") { (view: CrowbarComposerActionView, value: String) in view.action = value }
      Prop("guarded") { (view: CrowbarComposerActionView, value: Bool) in view.guarded = value }
      Prop("icon") { (view: CrowbarComposerActionView, value: String) in view.icon = value }
      Prop("label") { (view: CrowbarComposerActionView, value: String) in view.label = value }
      Prop("fill") { (view: CrowbarComposerActionView, value: UIColor) in view.fill = value }
      Prop("symbolColor") { (view: CrowbarComposerActionView, value: UIColor) in
        view.symbolColor = value
      }
      Prop("disabled") { (view: CrowbarComposerActionView, value: Bool) in view.disabled = value }
      Prop("loading") { (view: CrowbarComposerActionView, value: Bool) in view.loading = value }
      Prop("menuItems") { (view: CrowbarComposerActionView, value: [[String: Any]]) in
        view.menuItems = value
      }
      Prop("appearance") { (view: CrowbarComposerActionView, value: String) in
        view.appearance = value
      }
      OnViewDidUpdateProps { (view: CrowbarComposerActionView) in view.sync() }
    }
  }
}
