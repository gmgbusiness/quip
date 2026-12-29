/**
 * New shipment box-list helpers: labels, remove, Undo restore, and post-remove focus.
 * Browser: window.QuipBoxes. Node tests: module.exports.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.QuipBoxes = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  /**
   * Fresh box group: measurements start at 0 and Quantity starts at 1.
   * There is no stored default-box fallback.
   */
  function emptyBox() {
    return {
      weightKg: 0,
      lengthCm: 0,
      widthCm: 0,
      heightCm: 0,
      quantity: 1,
    };
  }

  /**
   * Returns a field-level error when a measurement is missing, not a number, or not greater than zero.
   */
  function measurementError(value) {
    var number = Number(value);
    if (!isFinite(number) || number <= 0) {
      return "Enter a measurement greater than zero.";
    }
    return "";
  }

  /**
   * Returns a field-level error when quantity is missing or less than 1.
   */
  function quantityError(value) {
    var quantity = parseInt(value, 10);
    if (!quantity || quantity < 1) {
      return "Enter a quantity of at least 1.";
    }
    return "";
  }

  /**
   * Copies one box so Undo restores the values captured at removal.
   */
  function cloneBox(box) {
    var source = box || {};
    return {
      weightKg: source.weightKg,
      lengthCm: source.lengthCm,
      widthCm: source.widthCm,
      heightCm: source.heightCm,
      quantity: source.quantity,
    };
  }

  /**
   * Visible group label matching the 1-based box number.
   */
  function boxLabel(index) {
    return "Box " + (Number(index) + 1);
  }

  /**
   * Accessible name for the Remove box control, matching the visible numbering.
   */
  function removeAriaLabel(index) {
    return "Remove box " + (Number(index) + 1);
  }

  /**
   * Header rows and Remove box render only when two or more boxes exist.
   */
  function showBoxHeaders(count) {
    return Number(count) > 1;
  }

  /**
   * Removes one box when at least two remain afterwards. Returns null when
   * the form would drop below the one-box minimum.
   */
  function removeAt(boxes, index) {
    var list = Array.isArray(boxes) ? boxes.slice() : [];
    var at = Number(index);
    if (list.length < 2 || at < 0 || at >= list.length || at !== Math.floor(at)) {
      return null;
    }
    var removed = cloneBox(list[at]);
    list.splice(at, 1);
    return {
      boxes: list,
      removed: removed,
      index: at,
    };
  }

  /**
   * Inserts a previously removed box at its original index.
   */
  function restoreAt(boxes, box, index) {
    var list = Array.isArray(boxes) ? boxes.slice() : [];
    var at = Number(index);
    if (at < 0 || at !== Math.floor(at)) {
      at = 0;
    }
    if (at > list.length) {
      at = list.length;
    }
    list.splice(at, 0, cloneBox(box));
    return list;
  }

  /**
   * Focus after removal: the header of the box that took the removed place,
   * or Add box when the last box was removed or one box remains.
   */
  function focusAfterRemove(removedIndex, remainingCount) {
    var remaining = Number(remainingCount);
    var at = Number(removedIndex);
    if (remaining <= 1 || at >= remaining) {
      return { type: "add-box" };
    }
    return { type: "header", index: at };
  }

  /**
   * Snackbar copy for a removal. The visible sentence names the box number.
   */
  function removedMessage(index) {
    return "Box " + (Number(index) + 1) + " removed";
  }

  return {
    emptyBox: emptyBox,
    measurementError: measurementError,
    quantityError: quantityError,
    cloneBox: cloneBox,
    boxLabel: boxLabel,
    removeAriaLabel: removeAriaLabel,
    showBoxHeaders: showBoxHeaders,
    removeAt: removeAt,
    restoreAt: restoreAt,
    focusAfterRemove: focusAfterRemove,
    removedMessage: removedMessage,
  };
});
