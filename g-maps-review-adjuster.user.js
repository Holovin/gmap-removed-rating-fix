// ==UserScript==
// @name         Google Maps Removed Reviews Rating Range
// @namespace    local.google-maps-removed-reviews-rating-range
// @version      1.0.6
// @description  Shows a weighted rating range in Google Maps when removed-review notices are visible.
// @match        https://www.google.com/maps*
// @match        https://www.google.com/*/maps*
// @include      https://www.google.*/maps*
// @include      https://www.google.*/*/maps*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  "use strict";

  var BADGE_CLASS = "gmaps-removed-reviews-rating-range";
  var BADGE_ATTR = "data-gmaps-removed-reviews-rating-range";
  var NOTICE_RE = /(\d[\d,.\s]*)\s*(?:-|to|\u2013|\u2014)\s*(\d[\d,.\s]*)\s+reviews?\s+removed\s+due\s+to\s+defamation\s+complaints/i;
  var REVIEW_COUNT_RE = /^(\d[\d,.\s]*)\s+reviews?$/i;
  var RATING_RE = /^([1-5][.,]\d+)$/;
  var RATING_ARIA_RE = /^([1-5](?:[.,]\d+)?)\s+stars?$/i;
  var HISTOGRAM_ARIA_RE = /^([1-5])\s+stars?,\s+(\d[\d,.\s]*)\s+reviews?$/i;

  var scanTimer = 0;
  var observer = null;

  function normalizeText(text) {
    return String(text || "").replace(/\s+/g, " ").trim();
  }

  function parseInteger(text) {
    var digits = String(text || "").replace(/\D/g, "");
    return digits ? Number(digits) : NaN;
  }

  function parseRating(text) {
    var normalized = normalizeText(text).replace(",", ".");
    return RATING_RE.test(normalized) ? Number(normalized) : NaN;
  }

  function parseNoticeRange(text) {
    var match = normalizeText(text).match(NOTICE_RE);
    var first;
    var second;

    if (!match) {
      return null;
    }

    first = parseInteger(match[1]);
    second = parseInteger(match[2]);
    if (!Number.isFinite(first) || !Number.isFinite(second)) {
      return null;
    }

    return {
      min: Math.min(first, second),
      max: Math.max(first, second)
    };
  }

  function hasBadgeAncestor(element) {
    while (element && element !== document.body) {
      if (element.getAttribute && element.getAttribute(BADGE_ATTR) === "true") {
        return true;
      }
      element = element.parentElement;
    }

    return false;
  }

  function isVisible(element) {
    var style;
    var rect;

    if (!element || !(element instanceof HTMLElement)) {
      return false;
    }
    if (hasBadgeAncestor(element)) {
      return false;
    }

    style = window.getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") {
      return false;
    }

    rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function getElementText(element) {
    return normalizeText(element.innerText || element.textContent || "");
  }

  function getExactReviewCount(element) {
    var text = getElementText(element);
    var match = text.match(REVIEW_COUNT_RE);
    var count;

    if (!match) {
      return null;
    }
    if (/\b[1-5][.,]\d\b/.test(text)) {
      return null;
    }

    count = parseInteger(match[1]);
    return Number.isFinite(count) && count > 0 ? count : null;
  }

  function parseRatingAria(element) {
    var label;
    var match;

    if (!element || !element.getAttribute) {
      return NaN;
    }

    label = normalizeText(element.getAttribute("aria-label") || "").replace(",", ".");
    match = label.match(RATING_ARIA_RE);
    return match ? Number(match[1]) : NaN;
  }

  function parseHistogramAria(element) {
    var label;
    var match;
    var stars;
    var count;

    if (!element || !element.getAttribute) {
      return null;
    }

    label = normalizeText(element.getAttribute("aria-label") || "");
    match = label.match(HISTOGRAM_ARIA_RE);
    if (!match) {
      return null;
    }

    stars = Number(match[1]);
    count = parseInteger(match[2]);
    if (!Number.isFinite(stars) || !Number.isFinite(count) || count <= 0) {
      return null;
    }

    return {
      stars: stars,
      count: count
    };
  }

  function toArray(list) {
    return Array.prototype.slice.call(list || []);
  }

  function containsElement(list, element) {
    var i;

    for (i = 0; i < list.length; i += 1) {
      if (list[i] === element) {
        return true;
      }
    }

    return false;
  }

  function findNoticeElements() {
    var phrase = "reviews removed due to defamation complaints";
    var nodes = toArray(document.querySelectorAll("div, span"));
    var candidates = [];
    var result = [];
    var i;
    var j;
    var element;
    var text;
    var hasChildCandidate;

    for (i = 0; i < nodes.length; i += 1) {
      element = nodes[i];
      text = normalizeText(element.textContent || "");
      if (
        text.toLowerCase().indexOf(phrase) !== -1 &&
        parseNoticeRange(getElementText(element)) &&
        isVisible(element)
      ) {
        candidates.push(element);
      }
    }

    for (i = 0; i < candidates.length; i += 1) {
      hasChildCandidate = false;
      for (j = 0; j < candidates.length; j += 1) {
        if (i !== j && candidates[i].contains(candidates[j])) {
          hasChildCandidate = true;
          break;
        }
      }

      if (!hasChildCandidate) {
        result.push(candidates[i]);
      }
    }

    return result;
  }

  function findReviewCountCandidates(scope, noticeElement) {
    var noticeRect = noticeElement.getBoundingClientRect();
    var nodes = toArray(scope.querySelectorAll("div, span, button"));
    var candidates = [];
    var i;
    var element;
    var count;
    var rect;

    for (i = 0; i < nodes.length; i += 1) {
      element = nodes[i];
      count = getExactReviewCount(element);

      if (!count || !isVisible(element) || noticeElement.contains(element)) {
        continue;
      }

      rect = element.getBoundingClientRect();
      if (rect.bottom <= noticeRect.top + 8) {
        candidates.push({
          element: element,
          count: count,
          rect: rect
        });
      }
    }

    candidates.sort(function (a, b) {
      var aDistance = Math.abs(noticeRect.top - a.rect.bottom);
      var bDistance = Math.abs(noticeRect.top - b.rect.bottom);
      return aDistance - bDistance;
    });

    return candidates;
  }

  function findRatingCandidates(scope, noticeElement) {
    var noticeRect = noticeElement.getBoundingClientRect();
    var nodes = toArray(scope.querySelectorAll("div, span"));
    var candidates = [];
    var i;
    var element;
    var rating;
    var rect;

    for (i = 0; i < nodes.length; i += 1) {
      element = nodes[i];
      rating = parseRating(getElementText(element));

      if (!Number.isFinite(rating) || !isVisible(element)) {
        continue;
      }

      rect = element.getBoundingClientRect();
      if (rect.bottom <= noticeRect.top + 8) {
        candidates.push({
          element: element,
          rating: rating,
          rect: rect
        });
      }
    }

    return candidates;
  }

  function findAttributeRatingCandidates(scope, noticeElement) {
    var noticeRect = noticeElement.getBoundingClientRect();
    var nodes = toArray(scope.querySelectorAll("[role='img'][aria-label]"));
    var candidates = [];
    var i;
    var element;
    var rating;
    var rect;

    for (i = 0; i < nodes.length; i += 1) {
      element = nodes[i];
      rating = parseRatingAria(element);

      if (!Number.isFinite(rating) || !isVisible(element)) {
        continue;
      }

      rect = element.getBoundingClientRect();
      if (rect.bottom <= noticeRect.top + 8) {
        candidates.push({
          element: element,
          rating: rating,
          rect: rect
        });
      }
    }

    return candidates;
  }

  function extractHistogramData(scope, noticeElement) {
    var noticeRect = noticeElement.getBoundingClientRect();
    var nodes = toArray(scope.querySelectorAll("[role='img'][aria-label]"));
    var totalCount = 0;
    var totalStars = 0;
    var rows = 0;
    var i;
    var element;
    var row;
    var rect;

    for (i = 0; i < nodes.length; i += 1) {
      element = nodes[i];
      row = parseHistogramAria(element);
      if (!row || !isVisible(element)) {
        continue;
      }

      rect = element.getBoundingClientRect();
      if (rect.bottom > noticeRect.top + 8) {
        continue;
      }

      rows += 1;
      totalCount += row.count;
      totalStars += row.stars * row.count;
    }

    if (rows < 2 || totalCount <= 0) {
      return null;
    }

    return {
      rating: totalStars / totalCount,
      reviewCount: totalCount
    };
  }

  function extractAttributeRatingData(scope, noticeElement) {
    var reviewCounts = findReviewCountCandidates(scope, noticeElement);
    var ratings = findAttributeRatingCandidates(scope, noticeElement);
    var histogram = extractHistogramData(scope, noticeElement);
    var bestRating = null;
    var bestReview = null;
    var score;
    var bestScore = Infinity;
    var i;
    var j;

    if (!reviewCounts.length && !histogram) {
      return null;
    }

    if (reviewCounts.length && ratings.length) {
      for (i = 0; i < reviewCounts.length; i += 1) {
        for (j = 0; j < ratings.length; j += 1) {
          score = distanceBetweenRects(reviewCounts[i].rect, ratings[j].rect);
          if (score < bestScore) {
            bestScore = score;
            bestReview = reviewCounts[i];
            bestRating = ratings[j];
          }
        }
      }
    }

    if (bestReview && bestRating) {
      return {
        rating: bestRating.rating,
        reviewCount: histogram ? histogram.reviewCount : bestReview.count,
        reviewCountElement: bestReview.element
      };
    }

    if (histogram && reviewCounts.length) {
      bestReview = reviewCounts[0];
      return {
        rating: histogram.rating,
        reviewCount: histogram.reviewCount,
        reviewCountElement: bestReview.element
      };
    }

    return null;
  }

  function rectCenter(rect) {
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2
    };
  }

  function distanceBetweenRects(a, b) {
    var centerA = rectCenter(a);
    var centerB = rectCenter(b);
    var dx = centerA.x - centerB.x;
    var dy = centerA.y - centerB.y;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function extractRatingData(scope, noticeElement) {
    var attributeData = extractAttributeRatingData(scope, noticeElement);
    var reviewCounts = findReviewCountCandidates(scope, noticeElement);
    var ratings = findRatingCandidates(scope, noticeElement);
    var best = null;
    var review;
    var rating;
    var score;
    var i;
    var j;

    if (attributeData) {
      return attributeData;
    }

    if (!reviewCounts.length || !ratings.length) {
      return null;
    }

    for (i = 0; i < reviewCounts.length; i += 1) {
      review = reviewCounts[i];
      for (j = 0; j < ratings.length; j += 1) {
        rating = ratings[j];
        score = distanceBetweenRects(review.rect, rating.rect);

        if (!best || score < best.score) {
          best = {
            score: score,
            rating: rating.rating,
            reviewCount: review.count,
            reviewCountElement: review.element
          };
        }
      }
    }

    return best;
  }

  function findRatingDataForNotice(noticeElement) {
    var scope = noticeElement.parentElement;
    var depth = 0;
    var data;

    while (scope && scope !== document.body && depth < 24) {
      data = extractRatingData(scope, noticeElement);
      if (data) {
        return data;
      }

      scope = scope.parentElement;
      depth += 1;
    }

    return extractRatingData(document.body, noticeElement);
  }

  function weightedRating(currentRating, currentReviewCount, addedOneStarReviews) {
    return (
      (currentRating * currentReviewCount + addedOneStarReviews) /
      (currentReviewCount + addedOneStarReviews)
    );
  }

  function removedReviewPercent(currentReviewCount, removedReviewCount) {
    return (removedReviewCount / (currentReviewCount + removedReviewCount)) * 100;
  }

  function formatOneDecimal(value) {
    return (Math.round(value * 10) / 10).toFixed(1);
  }

  function formatPercent(value) {
    return formatOneDecimal(value) + "%";
  }

  function formatRange(lower, upper) {
    var lowerText = formatOneDecimal(lower);
    var upperText = formatOneDecimal(upper);

    if (lowerText === upperText) {
      return lowerText;
    }

    return lowerText + " – " + upperText;
  }

  function formatRemovedPercentRange(lower, upper) {
    var lowerText = formatPercent(lower);
    var upperText = formatPercent(upper);

    if (lowerText === upperText) {
      return "✂️ " + lowerText;
    }

    return "✂️ " + lowerText + " – " + upperText;
  }

  function findDirectBadge(parent) {
    var children = parent.children;
    var i;

    for (i = 0; i < children.length; i += 1) {
      if (children[i].className === BADGE_CLASS) {
        return children[i];
      }
    }

    return null;
  }

  function clearElement(element) {
    while (element.firstChild) {
      element.removeChild(element.firstChild);
    }
  }

  function appendBadgeLine(badge, text) {
    var line = document.createElement("div");
    line.textContent = text;
    badge.appendChild(line);
  }

  function renderBadge(reviewCountElement, ratingText, removedPercentText) {
    var parent = reviewCountElement.parentElement;
    var badge;

    if (!parent) {
      return null;
    }

    badge = findDirectBadge(parent);
    if (!badge) {
      badge = document.createElement("div");
      badge.className = BADGE_CLASS;
      badge.setAttribute(BADGE_ATTR, "true");
      badge.style.color = "#70757a";
      badge.style.fontSize = "12px";
      badge.style.fontWeight = "400";
      badge.style.lineHeight = "16px";
      badge.style.marginTop = "10px";
      badge.style.textAlign = "center";
      badge.style.whiteSpace = "nowrap";
      reviewCountElement.parentNode.insertBefore(badge, reviewCountElement.nextSibling);
    }

    clearElement(badge);
    appendBadgeLine(badge, ratingText);
    appendBadgeLine(badge, removedPercentText);
    return badge;
  }

  function removeStaleBadges(liveBadges) {
    var badges = toArray(document.querySelectorAll("." + BADGE_CLASS));
    var i;

    for (i = 0; i < badges.length; i += 1) {
      if (!containsElement(liveBadges, badges[i])) {
        badges[i].parentNode.removeChild(badges[i]);
      }
    }
  }

  function scanPage() {
    var liveBadges = [];
    var noticeElements = findNoticeElements();
    var i;
    var noticeElement;
    var range;
    var data;
    var lower;
    var upper;
    var lowerRemovedPercent;
    var upperRemovedPercent;
    var badge;

    for (i = 0; i < noticeElements.length; i += 1) {
      noticeElement = noticeElements[i];
      range = parseNoticeRange(getElementText(noticeElement));
      if (!range) {
        continue;
      }

      data = findRatingDataForNotice(noticeElement);
      if (!data) {
        continue;
      }

      lower = weightedRating(data.rating, data.reviewCount, range.max);
      upper = weightedRating(data.rating, data.reviewCount, range.min);
      lowerRemovedPercent = removedReviewPercent(data.reviewCount, range.min);
      upperRemovedPercent = removedReviewPercent(data.reviewCount, range.max);
      badge = renderBadge(
        data.reviewCountElement,
        formatRange(lower, upper),
        formatRemovedPercentRange(lowerRemovedPercent, upperRemovedPercent)
      );
      if (badge) {
        liveBadges.push(badge);
      }
    }

    removeStaleBadges(liveBadges);
  }

  function scheduleScan() {
    window.clearTimeout(scanTimer);
    scanTimer = window.setTimeout(scanPage, 250);
  }

  function start() {
    scheduleScan();

    if (observer) {
      observer.disconnect();
    }

    observer = new MutationObserver(scheduleScan);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true
    });
  }

  if (document.body) {
    start();
  } else {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  }
})();
