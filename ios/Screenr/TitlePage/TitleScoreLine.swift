import ScreenrKit
import SwiftUI

// TMDB's user score, then a text link to the title's Rotten Tomatoes page,
// which opens in the browser and goes beneath the score when the line is too
// narrow for both. Nothing shows without either.
struct TitleScoreLine: View {
  let score: TMDBScore?
  let rottenTomatoes: URL?

  var body: some View {
    if score != nil || rottenTomatoes != nil {
      FlowLayout(spacing: 12) {
        if let score {
          TMDBScoreBadge(score: score, style: .subheadline)
        }
        if let rottenTomatoes {
          InlineTextAction(words: "Rotten Tomatoes") {
            Link("Rotten Tomatoes", destination: rottenTomatoes)
          }
        }
      }
    }
  }
}
