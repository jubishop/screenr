import ScreenrKit
import SwiftUI

// A profile, `/people/<username>`. The viewer's own profile is the root of
// the You tab. Every member who can see the profile gets the person, their
// relationship actions, their top 10, and their friends; only the person and
// their friends get the person's activity and links to their Want to watch,
// Watching, and Recommends pages, which the server leaves out for anyone
// else, as on the web.
struct ProfileView: View {
  let model: ScreenModel
  let destination: Destination
  // On the viewer's own profile, adds Edit to the Top 10 heading, such as to
  // open the top 10 editor. Nil leaves Edit out.
  var editTopTen: (() -> Void)?
  @Environment(\.screenrAPI) private var api
  @Environment(ShellModel.self) private var shell

  var body: some View {
    let actions = ProfileModel(shell: shell) { await model.refresh() }
    ProfilePage(
      model: model,
      feed: FeedModel(
        api: api,
        refresh: { await model.refresh() },
        showOlder: { await model.showOlder() },
        // Blocking the person from the offer after a report here closes the
        // profile, as its own Block does.
        reports: ReportModel(api: api, refresh: { await model.refresh() }) { person in
          await actions.block(person, onProfileOf: username)
        }
      ),
      actions: actions,
      username: username,
      isYouRoot: destination == shell.router.root(of: .you),
      editTopTen: editTopTen
    )
  }

  private var username: String {
    guard case .profile(let username) = destination else { return "" }
    return username
  }
}

// The models live here, outside the screen's content, so drafts in the
// activity and the reader's place survive a failed read.
private struct ProfilePage: View {
  let model: ScreenModel
  let username: String
  // Whether this is the You tab's profile, whose bar also holds Settings and
  // the bell.
  let isYouRoot: Bool
  let editTopTen: (() -> Void)?
  @State private var feed: FeedModel
  @State private var actions: ProfileModel

  init(
    model: ScreenModel,
    feed: FeedModel,
    actions: ProfileModel,
    username: String,
    isYouRoot: Bool,
    editTopTen: (() -> Void)?
  ) {
    self.model = model
    self.username = username
    self.isYouRoot = isYouRoot
    self.editTopTen = editTopTen
    _feed = State(initialValue: feed)
    _actions = State(initialValue: actions)
  }

  var body: some View {
    ScreenContent(model: model) { screen in
      if case .profile(let page) = screen.content {
        let profile = page.profile
        let relationship = Relationship(profile, viewer: screen.user.userId)
        FeedList(
          feed: feed,
          snapshot: page.conversations,
          viewer: screen.user,
          emptyMessage: profile.canRead
            ? "Your entries and friends’ discussions will appear here." : nil,
          headerRequests: 0,
          history: screen.historyPage,
          pickFriends: page.pickFriends
        ) {
          VStack(alignment: .leading, spacing: 20) {
            ProfileHeader(profile: profile, relationship: relationship, actions: actions)
            TopTenSection(
              entries: page.topTen,
              owner: relationship == .own ? .viewer(edit: editTopTen) : .otherMember
            )
            if profile.canRead {
              ProfileListLinks(username: profile.person.username)
            }
            ProfileFriends(friends: profile.friends)
            if !profile.canRead {
              Text("You’ll see their activity after you become friends.")
                .foregroundStyle(.muted)
                .padding(.horizontal)
            }
          }
          .padding(.vertical)
        }
        .onChange(of: relationship, initial: true) { _, relationship in
          actions.reconcile(with: relationship)
        }
        .toolbar {
          if !relationship.menu.isEmpty {
            ToolbarItem(placement: .topBarTrailing) {
              ProfileMenu(
                person: profile.person,
                relationship: relationship,
                actions: actions,
                reports: feed.reports
              )
            }
          }
        }
      }
    }
    // On You, Share is in the bar from the first frame, disabled without a
    // profile to share. Joining once the profile loads, it would move Settings
    // and the bell from under a tap.
    .toolbar {
      if isYouRoot || person != nil {
        ToolbarItem(placement: .topBarTrailing) {
          ShareButton(
            destination: .profile(username: person?.username ?? username),
            subject: person?.displayName ?? username
          )
          .disabled(person == nil || model.value == nil)
        }
      }
    }
    .feedPrompts(feed)
    .reporting(feed.reports)
    // The header names the person, so the bar keeps the name small, from
    // the first read on.
    .toolbarTitleDisplayMode(.inline)
  }

  // Who the last loaded profile is, which a failed read keeps.
  private var person: Person? {
    guard case .profile(let page) = model.lastLoaded?.content else { return nil }
    return page.profile.person
  }
}
