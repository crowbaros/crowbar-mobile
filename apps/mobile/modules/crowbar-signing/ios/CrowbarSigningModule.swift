import CryptoKit
import ExpoModulesCore
import Foundation

public class CrowbarSigningModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CrowbarSigning")
    AsyncFunction("createKey", createKey)
    AsyncFunction("sign", signProof)
  }
}

private func createKey() throws -> [String: Any] {
  let key = try SecureEnclave.P256.Signing.PrivateKey()
  let point = key.publicKey.x963Representation.dropFirst()
  return [
    "handle": key.dataRepresentation.base64EncodedString(),
    "jwk": [
      "kty": "EC", "crv": "P-256",
      "x": base64url(point.prefix(32)), "y": base64url(point.suffix(32))
    ]
  ]
}

private func signProof(handle: String, input: String) throws -> String {
  guard let wrapped = Data(base64Encoded: handle) else {
    throw CryptoKitError.incorrectParameterSize
  }
  let key = try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: wrapped)
  return base64url(try key.signature(for: Data(input.utf8)).rawRepresentation)
}

private func base64url(_ data: Data) -> String {
  data.base64EncodedString()
    .replacingOccurrences(of: "+", with: "-")
    .replacingOccurrences(of: "/", with: "_")
    .replacingOccurrences(of: "=", with: "")
}
