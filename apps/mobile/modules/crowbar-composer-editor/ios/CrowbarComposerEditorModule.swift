import ExpoModulesCore
import UIKit

public final class CrowbarComposerEditorModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CrowbarComposerEditor")

    View(CrowbarComposerEditorView.self) {
      ViewName("Editor")
      Events("onEdit", "onEditorFocus", "onEditorBlur", "onEditorSubmit", "onNaturalHeight")
      Prop("text") { (view: CrowbarComposerEditorView, value: String) in view.text = value }
      Prop("editCount") { (view: CrowbarComposerEditorView, value: Int) in view.editCount = value }
      Prop("placeholder") { (view: CrowbarComposerEditorView, value: String) in
        view.placeholder = value
      }
      Prop("label") { (view: CrowbarComposerEditorView, value: String) in view.label = value }
      Prop("textColor") { (view: CrowbarComposerEditorView, value: UIColor) in
        view.textColor = value
      }
      Prop("placeholderColor") { (view: CrowbarComposerEditorView, value: UIColor) in
        view.placeholderColor = value
      }
      Prop("caretColor") { (view: CrowbarComposerEditorView, value: UIColor) in
        view.caretColor = value
      }
      Prop("editable") { (view: CrowbarComposerEditorView, value: Bool) in view.editable = value }
      Prop("maxHeight") { (view: CrowbarComposerEditorView, value: Double) in
        view.maxHeight = CGFloat(value)
      }
      Prop("returnSubmits") { (view: CrowbarComposerEditorView, value: Bool) in
        view.returnSubmits = value
      }
      OnViewDidUpdateProps { (view: CrowbarComposerEditorView) in view.applyProps() }
      AsyncFunction("focusEditor") { (view: CrowbarComposerEditorView) in view.focusEditor() }
      AsyncFunction("blurEditor") { (view: CrowbarComposerEditorView) in view.blurEditor() }
    }

    View(CrowbarKeyboardPageView.self) {
      ViewName("KeyboardPage")
      Events("onDockChange")
    }

    View(CrowbarDockView.self) {
      ViewName("Dock")
    }

    View(CrowbarUnderDockView.self) {
      ViewName("UnderDock")
      Events("onCoveredChange")
      Prop("rest") { (view: CrowbarUnderDockView, value: UnderDockRest) in view.rest = value }
      Prop("followsEnd") { (view: CrowbarUnderDockView, value: Bool) in view.followsEnd = value }
    }
  }
}
