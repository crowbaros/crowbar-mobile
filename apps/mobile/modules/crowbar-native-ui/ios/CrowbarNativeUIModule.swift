import ExpoModulesCore
import UIKit

public final class CrowbarNativeUIModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CrowbarNativeUI")

    AsyncFunction("prepareSearchField") { (placeholderColor: UIColor) in
      SearchFieldSetup.shared.apply(placeholderColor)
    }.runOnQueue(.main)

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
  }
}
