import Foundation

// What a push's alert shows once the notification extension has read its
// notification: who sent it, the action, and the comment's excerpt, which the
// payload's generic alert leaves out. iOS shows it as a Communication
// Notification: a direct message from the sender, with their name in place of
// a title and subtitle and their photo as its avatar. So the body leads with
// the action, such as "Replied to your comment about Harbor Lights: …", or
// with what a friend did, such as "Reviewed and recommends Harbor Lights".
// The member's own agent is no one to have a message from, so its alert is an
// ordinary one from Screenr with the bell's sentence.
public struct PushContent: Hashable, Sendable {
  // Nil for what the member's own agent did.
  public let sender: PushSender?
  public let body: String
  // Groups one conversation's alerts: a comment's or a friend's entry, the
  // APNs thread, or for a friendship or a title saved to watch together, its
  // sender.
  public let conversation: String

  public init(_ notification: PushNotification) {
    let item = notification.item
    sender =
      item.kind == .recommendation
      ? nil : PushSender(id: item.actorId, name: item.actor, photo: item.actorPhoto)
    conversation = notification.thread ?? item.actorId
    var about = ""
    if let title = notification.title { about = " about \(title)" }
    let action: String
    switch item.kind {
    case .friendRequest:
      body = "Sent you a friend request."
      return
    case .friendAccepted:
      body = "Became your friend."
      return
    case .comment: action = "Commented on your post" + about
    case .reply: action = "Replied to your comment" + about
    // What the friend did, such as "saved Harbor Lights to watch with you", or
    // where they mentioned the member, such as "mentioned you in a reply about
    // Harbor Lights"; without it, the bell's sentence.
    case .friendActivity, .mention, .pick:
      guard let activity = notification.activity, let first = activity.first else {
        body = item.message
        return
      }
      action = first.uppercased() + activity.dropFirst()
    // A kind this build does not know shows the bell's sentence for it.
    case .recommendation, .unknown:
      body = item.message
      return
    }
    // The server leaves a spoiler's text out; the alert never shows one.
    if notification.spoiler {
      body = action + ". Contains spoilers."
    } else if let excerpt = notification.excerpt {
      body = action + ": " + excerpt
    } else {
      body = action + "."
    }
  }
}

// The member a push is from.
public struct PushSender: Hashable, Sendable {
  // Their Screenr user ID.
  public let id: String
  public let name: String
  // Their profile photo's version, for `/api/photos/<id>/<photo>`, or nil
  // without one.
  public let photo: String?

  public init(id: String, name: String, photo: String?) {
    self.id = id
    self.name = name
    self.photo = photo
  }
}
