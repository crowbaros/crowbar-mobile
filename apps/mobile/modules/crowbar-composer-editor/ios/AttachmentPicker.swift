import AVFoundation
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// Presents one system picker at a time. It settles as soon as the person has chosen, because reading
/// a photo can include a download from iCloud.
@MainActor
final class AttachmentPicker: NSObject {
  struct CameraDenied: Error {}

  private var settle: ((String?) -> Void)?

  func choose(
    _ source: String, limit: Int, from presenter: UIViewController,
    then settle: @escaping (Result<String?, Error>) -> Void
  ) {
    finish(nil)
    switch source {
    case "camera":
      Task {
        // Without access UIKit shows a black camera and doesn't say why.
        guard await AVCaptureDevice.requestAccess(for: .video) else {
          return settle(.failure(CameraDenied()))
        }
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.mediaTypes = [UTType.image.identifier]
        picker.delegate = self
        present(picker, from: presenter, then: settle)
      }
    case "photos":
      // Without a photo library it needs no permission, because the picker runs in its own process.
      var configuration = PHPickerConfiguration()
      configuration.filter = .images
      configuration.selectionLimit = max(1, limit)
      configuration.selection = .ordered
      configuration.preferredAssetRepresentationMode = .current
      let picker = PHPickerViewController(configuration: configuration)
      picker.delegate = self
      present(picker, from: presenter, then: settle)
    default:
      let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.data], asCopy: true)
      picker.allowsMultipleSelection = limit > 1
      picker.delegate = self
      present(picker, from: presenter, then: settle)
    }
  }

  private func present(
    _ picker: UIViewController, from presenter: UIViewController,
    then settle: @escaping (Result<String?, Error>) -> Void
  ) {
    self.settle = { settle(.success($0)) }
    presenter.present(picker, animated: true)
    // A picker that is swiped away must not leave the app waiting.
    picker.presentationController?.delegate = self
  }

  private func finish(_ batch: String?) {
    let settle = settle
    self.settle = nil
    settle?(batch)
  }
}

extension AttachmentPicker: PHPickerViewControllerDelegate {
  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    picker.dismiss(animated: true)
    finish(results.isEmpty ? nil : AttachmentInbox.shared.put(photos: results.map(\.itemProvider)))
  }
}

extension AttachmentPicker: UIImagePickerControllerDelegate, UINavigationControllerDelegate {
  func imagePickerController(
    _ picker: UIImagePickerController,
    didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
  ) {
    picker.dismiss(animated: true)
    finish((info[.originalImage] as? UIImage).map { AttachmentInbox.shared.put(camera: $0) })
  }

  func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
    picker.dismiss(animated: true)
    finish(nil)
  }
}

extension AttachmentPicker: UIDocumentPickerDelegate {
  func documentPicker(
    _ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]
  ) {
    finish(urls.isEmpty ? nil : AttachmentInbox.shared.put(files: urls))
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { finish(nil) }
}

extension AttachmentPicker: UIAdaptivePresentationControllerDelegate {
  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    finish(nil)
  }
}
