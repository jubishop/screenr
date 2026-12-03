import ScreenrKit
import SwiftUI

// The terms agreement, as on the web, for a signed-in member who hasn't
// agreed to the current terms of use, new or existing: one checkbox
// confirming they're 18 or older and agree, with links to the terms and the
// privacy policy, and Continue, which waits for it. Signing out is the only
// other way on. Once the server records the agreement,
// `shell.checkAccount()` goes on to setup or the tabs.
struct TermsAgreementView: View {
  @Environment(\.screenrAPI) private var api
  @Environment(ShellModel.self) private var shell

  var body: some View {
    TermsAgreementForm(
      model: TermsAgreementModel(api: api) { [shell] in
        await shell.checkAccount()
      },
      signOut: SignOutModel(api: api)
    )
  }
}

private struct TermsAgreementForm: View {
  @State private var model: TermsAgreementModel
  @State private var signOut: SignOutModel

  init(model: TermsAgreementModel, signOut: SignOutModel) {
    _model = State(initialValue: model)
    _signOut = State(initialValue: signOut)
  }

  var body: some View {
    ScrollView {
      VStack(spacing: 32) {
        header
        links
        agreement
        SignOutButton(model: signOut)
      }
      .padding(.horizontal, 24)
      .padding(.vertical, 40)
      .frame(maxWidth: 480)
      .frame(maxWidth: .infinity)
    }
    .background(Color(uiColor: .systemBackground))
    .signOutFailure(signOut)
  }

  private var header: some View {
    VStack(spacing: 12) {
      Wordmark()
      Text("Screenr is for adults")
        .font(.title2.weight(.bold))
      Text(
        "Screenr is for people 18 or older, with zero tolerance for objectionable content and abusive members. Read the Terms of Use and the Privacy policy, then agree to continue."
      )
    }
    .multilineTextAlignment(.center)
  }

  private var links: some View {
    VStack(spacing: 12) {
      Link(destination: TermsAgreementModel.termsURL) {
        Label("Terms of Use", systemImage: "doc.text")
      }
      Link(destination: TermsAgreementModel.privacyURL) {
        Label("Privacy policy", systemImage: "hand.raised")
      }
    }
    .buttonStyle(.bordered)
  }

  private var agreement: some View {
    VStack(alignment: .leading, spacing: 16) {
      Toggle("I’m 18 or older, and I agree to the Terms of Use.", isOn: $model.agreed)
        .font(.headline)
      if let failure = model.failure {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Image(systemName: "exclamationmark.triangle.fill")
            .foregroundStyle(.red)
          Text(failure)
        }
        .font(.callout)
      }
      Button {
        Task { await model.agree() }
      } label: {
        ProgressLabel("Continue", busy: model.activity == .agreeing)
      }
      .buttonStyle(.accent)
      .controlSize(.large)
      .disabled(!model.canContinue)
    }
  }
}
