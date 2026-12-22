import ScreenrKit
import SwiftUI
import UIKit

// The top 10 editor's system list, from UIKit, since SwiftUI's List shows
// reorder handles only in edit mode, where rows do not swipe. Every row shows
// its handle and swipes to remove, and its content is a SwiftUI view. The
// rows follow the editor's entries: a drop or a removal shows at once, and a
// failed save puts the rows back.
struct TopTenEditorList: UIViewRepresentable {
  let editor: TopTenEditorModel
  // The editor's state, read here so the list updates when it changes.
  let entries: [TopTenEntry]
  let failure: String?
  let write: TopTenEditorModel.Write
  @Environment(\.imageSource) private var images

  func makeCoordinator() -> Coordinator {
    Coordinator()
  }

  func makeUIView(context: Context) -> UICollectionView {
    context.coordinator.makeList()
  }

  func updateUIView(_ list: UICollectionView, context: Context) {
    context.coordinator.show(self)
  }

  final class Coordinator: NSObject, UICollectionViewDelegate, UIGestureRecognizerDelegate {
    nonisolated enum Section: Hashable, Sendable {
      case failure
      case entries
    }

    nonisolated enum Row: Hashable, Sendable {
      case failure(String)
      // A top 10 entry, by title ID.
      case entry(String)
      // The list is empty.
      case empty
    }

    private var shown: TopTenEditorList?
    private var dataSource: UICollectionViewDiffableDataSource<Section, Row>?
    private weak var collection: UICollectionView?
    // The entry the latest drag picked up.
    private var dragged: String?
    // The way from the finger to the center of the row it drags, and nil when
    // no row is being dragged.
    private var grip: CGVector?

    func makeList() -> UICollectionView {
      let layout = UICollectionViewCompositionalLayout { [weak self] index, environment in
        var configuration = UICollectionLayoutListConfiguration(appearance: .insetGrouped)
        let section = self?.dataSource?.sectionIdentifier(for: index)
        configuration.footerMode = section == .entries ? .supplementary : .none
        configuration.trailingSwipeActionsConfigurationProvider = { [weak self] indexPath in
          self?.removal(at: indexPath)
        }
        return NSCollectionLayoutSection.list(using: configuration, layoutEnvironment: environment)
      }
      let list = UICollectionView(frame: .zero, collectionViewLayout: layout)
      list.delegate = self
      list.addGestureRecognizer(makeDrag())
      let entryCell = UICollectionView.CellRegistration<UICollectionViewListCell, String> {
        [weak self] cell, _, id in
        guard let shown = self?.shown, let entry = shown.entries.first(where: { $0.id == id })
        else { return }
        cell.contentConfiguration = UIHostingConfiguration {
          TopTenEditorRow(entry: entry)
            .environment(\.imageSource, shown.images)
        }
        cell.accessories = [.reorder(displayed: .always)]
      }
      let noteCell = UICollectionView.CellRegistration(handler: Self.showNote)
      let footer = UICollectionView.SupplementaryRegistration<UICollectionViewListCell>(
        elementKind: UICollectionView.elementKindSectionFooter
      ) { view, _, _ in
        view.contentConfiguration = UIHostingConfiguration {
          Text(
            "Drag a title by its handle to change its rank. Swipe left to remove it; it stays recommended."
          )
          .font(.footnote)
          .foregroundStyle(.muted)
          .frame(maxWidth: .infinity, alignment: .leading)
        }
      }
      let dataSource = UICollectionViewDiffableDataSource<Section, Row>(
        collectionView: list
      ) { list, indexPath, row in
        if case .entry(let id) = row {
          return list.dequeueConfiguredReusableCell(using: entryCell, for: indexPath, item: id)
        }
        return list.dequeueConfiguredReusableCell(using: noteCell, for: indexPath, item: row)
      }
      dataSource.supplementaryViewProvider = { list, _, indexPath in
        list.dequeueConfiguredReusableSupplementary(using: footer, for: indexPath)
      }
      dataSource.reorderingHandlers.canReorderItem = { [weak self] row in
        guard case .entry = row else { return false }
        return self?.shown?.write == .idle
      }
      dataSource.reorderingHandlers.didReorder = { [weak self] transaction in
        self?.dropped(transaction)
      }
      self.dataSource = dataSource
      collection = list
      return list
    }

    // Shows the editor's entries and failure, moving, adding, and removing
    // rows to match.
    func show(_ list: TopTenEditorList) {
      let previous = shown?.entries
      shown = list
      guard let dataSource else { return }
      var snapshot = NSDiffableDataSourceSnapshot<Section, Row>()
      if let failure = list.failure {
        snapshot.appendSections([.failure])
        snapshot.appendItems([.failure(failure)], toSection: .failure)
      }
      snapshot.appendSections([.entries])
      snapshot.appendItems(
        list.entries.isEmpty ? [.empty] : list.entries.map { .entry($0.id) },
        toSection: .entries
      )
      // Rows that stay show their new rank.
      let kept = list.entries.filter { entry in
        previous?.contains { $0.id == entry.id } ?? false
      }
      snapshot.reconfigureItems(kept.map { .entry($0.id) })
      // When rows come, go, or trade places beneath a drag, such as after a
      // change on the web, UIKit can crash or drop another row.
      if snapshot.itemIdentifiers != dataSource.snapshot().itemIdentifiers { cancelDrag() }
      dataSource.apply(snapshot, animatingDifferences: previous != nil)
    }

    // The gesture that drags a row by its handle. It belongs to the list,
    // since UIKit can rebuild every handle at any moment, such as when it
    // finishes loading accessibility support, which UI tests also use. That
    // ends the gesture of the handle being dragged, and its row would drop
    // back where it was.
    private func makeDrag() -> UILongPressGestureRecognizer {
      let drag = UILongPressGestureRecognizer(target: self, action: #selector(follow))
      drag.minimumPressDuration = 0
      drag.delegate = self
      return drag
    }

    @objc func follow(_ drag: UILongPressGestureRecognizer) {
      guard let list = drag.view as? UICollectionView else { return }
      let finger = drag.location(in: list)
      switch drag.state {
      case .began:
        guard let indexPath = list.indexPathForItem(at: finger),
          let row = list.cellForItem(at: indexPath),
          list.beginInteractiveMovementForItem(at: indexPath)
        else { return }
        grip = CGVector(dx: row.center.x - finger.x, dy: row.center.y - finger.y)
      case .changed:
        guard let grip else { return }
        list.updateInteractiveMovementTargetPosition(
          CGPoint(x: finger.x + grip.dx, y: finger.y + grip.dy)
        )
      case .ended:
        guard grip != nil else { return }
        grip = nil
        list.endInteractiveMovement()
      case .cancelled: cancelDrag()
      default: break
      }
    }

    // Returns the row being dragged to its place. The rest of its touch does
    // nothing.
    private func cancelDrag() {
      guard grip != nil else { return }
      grip = nil
      collection?.cancelInteractiveMovement()
    }

    // Only a touch on a handle drags, one row at a time. Elsewhere the list
    // scrolls and swipes.
    func gestureRecognizer(
      _ gestureRecognizer: UIGestureRecognizer,
      shouldReceive touch: UITouch
    ) -> Bool {
      grip == nil && Self.isHandle(touch.view)
    }

    // The handle's own gesture gives way to the list's.
    func gestureRecognizer(
      _ gestureRecognizer: UIGestureRecognizer,
      shouldBeRequiredToFailBy other: UIGestureRecognizer
    ) -> Bool {
      Self.isHandle(other.view)
    }

    // The handle is the only control UIKit puts directly in a row.
    private static func isHandle(_ view: UIView?) -> Bool {
      view is UIControl && view?.superview is UICollectionViewListCell
    }

    // Saves the dropped order. When nothing saves, such as for a drop in
    // place, the rows return to the editor's order once the drop finishes.
    private func dropped(_ transaction: NSDiffableDataSourceTransaction<Section, Row>) {
      let order = transaction.finalSnapshot.itemIdentifiers(inSection: .entries)
        .compactMap { row -> String? in
          guard case .entry(let id) = row else { return nil }
          return id
        }
      let picked = dragged
      dragged = nil
      guard let shown, shown.editor.drop(order, dragged: picked) == nil else { return }
      Task { show(shown) }
    }

    // Swiping a row offers Remove while no change is saving.
    private func removal(at indexPath: IndexPath) -> UISwipeActionsConfiguration? {
      guard let shown, shown.write == .idle,
        case .entry(let id)? = dataSource?.itemIdentifier(for: indexPath),
        let entry = shown.entries.first(where: { $0.id == id })
      else { return nil }
      let remove = UIContextualAction(style: .destructive, title: "Remove") { _, _, done in
        shown.editor.remove(entry)
        done(true)
      }
      // The system's red falls short of 4.5:1 contrast with the white title.
      remove.backgroundColor = UIColor(red: 0.72, green: 0.09, blue: 0.09, alpha: 1)
      return UISwipeActionsConfiguration(actions: [remove])
    }

    // A drag stays among the entries, and remembers which entry it picked up.
    func collectionView(
      _ collectionView: UICollectionView,
      targetIndexPathForMoveOfItemFromOriginalIndexPath original: IndexPath,
      atCurrentIndexPath current: IndexPath,
      toProposedIndexPath proposed: IndexPath
    ) -> IndexPath {
      if case .entry(let id)? = dataSource?.itemIdentifier(for: original) { dragged = id }
      guard let section = dataSource?.snapshot().indexOfSection(.entries) else { return current }
      if proposed.section < section { return IndexPath(item: 0, section: section) }
      if proposed.section > section {
        let count = collectionView.numberOfItems(inSection: section)
        return IndexPath(item: max(count - 1, 0), section: section)
      }
      return proposed
    }

    func collectionView(
      _ collectionView: UICollectionView,
      shouldHighlightItemAt indexPath: IndexPath
    ) -> Bool {
      false
    }

    // A row that is not an entry: the failure or the empty list's note.
    private static func showNote(
      in cell: UICollectionViewListCell,
      at indexPath: IndexPath,
      _ row: Row
    ) {
      cell.contentConfiguration = UIHostingConfiguration {
        switch row {
        case .failure(let message):
          FailureLabel(message)
        case .empty:
          Text("Rank up to 10 titles you recommend. Choose Add to top 10 on a title page to start.")
            .foregroundStyle(.muted)
        case .entry:
          EmptyView()
        }
      }
    }
  }
}
