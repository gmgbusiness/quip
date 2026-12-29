/**
 * Booked-page helpers for pickup text, copies rule, and label-row names.
 * Browser: window.QuipBookedPanel. Node tests: module.exports.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.QuipBookedPanel = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  /**
   * Returns the toolbar Pickup/Drop-off value from the stored booking payload.
   * Pickup uses an en dash between ready and closing times. Missing times stay blank.
   */
  function pickupFieldValue(booking) {
    var details = booking || {};
    if (details.pickup === "drop") {
      return "Drop-off";
    }
    return String(details.readyTime || "") + "–" + String(details.closingTime || "");
  }

  /**
   * Returns the header supporting line: reference, carrier, and pickup or drop-off.
   * Omits blank parts so the line never invents a missing field.
   */
  function supportLine(reference, carrier, booking) {
    var parts = [];
    var ref = String(reference || "").trim();
    var name = String(carrier || "").trim();
    var details = booking || {};
    if (ref) {
      parts.push(ref);
    }
    if (name) {
      parts.push(name);
    }
    if (details.pickup === "drop") {
      parts.push("Drop-off");
    } else if (details.readyTime || details.closingTime || details.pickup === "pickup") {
      parts.push("Pickup " + pickupFieldValue(details));
    }
    return parts.join(" · ");
  }

  /**
   * Counts how many boxes are selected for print.
   */
  function selectedCount(flags) {
    var count = 0;
    (flags || []).forEach(function (on) {
      if (on) {
        count += 1;
      }
    });
    return count;
  }

  /**
   * Returns the indexes of boxes selected for print, in box order.
   */
  function selectedIndexes(flags) {
    var indexes = [];
    (flags || []).forEach(function (on, index) {
      if (on) {
        indexes.push(index);
      }
    });
    return indexes;
  }

  /**
   * Returns true when every box is selected and at least one box exists.
   */
  function allSelected(flags) {
    var total = (flags || []).length;
    return total > 0 && selectedCount(flags) === total;
  }

  /**
   * Returns the copies count for a print job.
   * All boxes selected uses the copies field; a subset prints one copy each.
   */
  function printCopyCount(flags, copiesValue) {
    if (!allSelected(flags)) {
      return 1;
    }
    return Math.max(1, parseInt(copiesValue, 10) || 1);
  }

  /**
   * Label-row text for the active copies rule. Updates as print selection changes.
   */
  function copiesRuleText(flags) {
    var selected = selectedCount(flags);
    var total = (flags || []).length;
    if (!selected) {
      return "Select at least one box to print.";
    }
    if (selected === total) {
      return "Copies apply to each label.";
    }
    return "A subset prints one copy of each selected box.";
  }

  /**
   * Labels heading support: box count and how many are selected for print.
   */
  function labelSummary(flags) {
    var total = (flags || []).length;
    var selected = selectedCount(flags);
    var boxWord = total === 1 ? "box" : "boxes";
    if (selected === total) {
      return total + " " + boxWord + " · all selected";
    }
    return total + " " + boxWord + " · " + selected + " selected";
  }

  /**
   * Status text for a label row. Previewing is the label in the preview pane.
   */
  function labelStatus(previewing) {
    return previewing ? "Previewing" : "Ready";
  }

  /**
   * Screen-reader name for a label row, including box number and print/preview state.
   */
  function labelRowName(index, selected, previewing) {
    var box = index + 1;
    return "Box " + box + ", Label " + box + ", " + labelStatus(previewing) + ", " +
      (selected ? "selected for print" : "not selected for print");
  }

  return {
    pickupFieldValue: pickupFieldValue,
    supportLine: supportLine,
    selectedCount: selectedCount,
    selectedIndexes: selectedIndexes,
    allSelected: allSelected,
    printCopyCount: printCopyCount,
    copiesRuleText: copiesRuleText,
    labelSummary: labelSummary,
    labelStatus: labelStatus,
    labelRowName: labelRowName,
  };
});
