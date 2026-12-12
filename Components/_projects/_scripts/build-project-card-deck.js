/**
 * build-project-card-deck.js
 * -----------------------------------------------------------------------
 * Renovation Project Component - CARD DECK page
 * (www.ericquiner.com/dev-our-renovation-portfolio)
 *
 * Reads configuration from the <script type="application/json"
 * id="projects-card-deck-config"> block in the page header, then fetches
 * the projects JSON and the card HTML template in parallel. Every record
 * that passes the config filters (PublishStatusID == 2) is sorted by Id,
 * highest first, used to replace [tokens] in a clone of the card
 * template, and the cards are injected into the configured target div.
 *
 * Follows the same structure as build-city-card-deck.js.
 *
 * Architecture note
 * -----------------
 * Data-fetching  ->  fetchProjectData()   returns the raw array
 * Filtering      ->  applyFilters()       returns a filtered array
 * Sorting        ->  sortProjects()       Id descending
 * Rendering      ->  renderCardDeck()     writes cards to the DOM
 *
 * Configuration block expected on the page
 * ----------------------------------------
 * <script type="application/json" id="projects-card-deck-config">
 * {
 *   "jsonUrl":             "https://...projectJSON.json",
 *   "htmlUrl":             "https://...display-project-card-deck.html",
 *   "cssUrl":              "https://...entity-component.css",
 *   "bootstrapUrl":        "(optional)",
 *   "targetDivId":         "projects-card-deck",
 *   "projectImageRootUrl": "https://...amazonaws.com/eq-realtor/_projects/",
 *   "filters": [
 *     { "field": "PublishStatusID", "operator": "eq", "value": 2 }
 *   ]
 * }
 * </script>
 *
 * Image URL construction
 * ----------------------
 * The card template builds the thumbnail path itself:
 *   [S3ProjectRoot][Folder]/logo-hero-images/[ThumbnailImage]
 * Before replacement each record is normalised:
 *   - string values trimmed
 *   - S3ProjectRoot falls back to config "projectImageRootUrl" if blank,
 *     and always ends in "/"
 *   - Folder has leading/trailing slashes stripped
 *   - ThumbnailImage / HeroImage file names are URL-encoded (handles
 *     spaces, "+", "#" etc. in S3 object names)
 *   - accidental double slashes in the resolved <img src> are collapsed
 *
 * Supported filter operators: eq, neq, gt, gte, lt, lte, contains
 * Multiple filter objects are combined with AND logic.
 *
 * Card link
 * ---------
 * The template links each card to /dev-project-details?ProjectId=[Id]
 * -----------------------------------------------------------------------
 */

(function () {
  "use strict";

  var LOG = "[ProjectCardDeck]";

  /** JSON fields that hold a bare image FILE NAME (URL-encoded before use). */
  var IMAGE_FILENAME_FIELDS = ["ThumbnailImage", "HeroImage"];


  /* =====================================================================
     1.  BOOTSTRAP - wait for DOM, then kick off the component
     ===================================================================== */
  document.addEventListener("DOMContentLoaded", initCardDeck);

  async function initCardDeck() {

    // -- 1a. Parse the configuration block ----------------------------------
    var config = loadConfig("projects-card-deck-config");
    if (!config) { return; }

    var jsonUrl             = config.jsonUrl;
    var htmlUrl             = config.htmlUrl;
    var cssUrl              = config.cssUrl;
    var bootstrapUrl        = config.bootstrapUrl;
    var targetDivId         = config.targetDivId;
    var projectImageRootUrl = config.projectImageRootUrl || "";
    var filters             = config.filters;

    // -- 1b. Validate required fields ----------------------------------------
    if (!jsonUrl || !htmlUrl || !targetDivId) {
      console.error(
        LOG + " Configuration is missing one or more required fields: " +
        "jsonUrl, htmlUrl, targetDivId."
      );
      return;
    }

    // -- 1c. Inject CSS assets (non-blocking) --------------------------------
    if (bootstrapUrl) { injectStylesheet(bootstrapUrl); }
    if (cssUrl)       { injectStylesheet(cssUrl); }

    // -- 1d. Locate the target div -------------------------------------------
    var targetDiv = document.getElementById(targetDivId);
    if (!targetDiv) {
      console.error(LOG + " Target div #" + targetDivId + " not found in the DOM.");
      return;
    }

    // -- 1e. Loading spinner (only if the markup doesn't already have one) ---
    if (!targetDiv.querySelector(".ripple-ring-spinner")) {
      showSpinner(targetDiv);
    }

    // -- 1f. Fetch data + template simultaneously, then render ---------------
    try {
      var results      = await Promise.all([fetchProjectData(jsonUrl), fetchTemplate(htmlUrl)]);
      var projectData  = results[0];
      var templateHtml = results[1];

      var filtered = applyFilters(projectData, filters);
      var sorted   = sortProjects(filtered);
      renderCardDeck(sorted, templateHtml, targetDiv, projectImageRootUrl);

    } catch (err) {
      console.error(LOG + " Failed to load project data:", err);
      showError(targetDiv);
    }
  }


  /* =====================================================================
     2.  CONFIG LOADER
     ===================================================================== */

  function loadConfig(scriptId) {
    var configEl = document.getElementById(scriptId);

    if (!configEl) {
      console.error(
        LOG + " Configuration block #" + scriptId + " not found. " +
        "Make sure the CONFIG code block is above the DISPLAY code block on the page."
      );
      return null;
    }

    try {
      return JSON.parse(configEl.textContent);
    } catch (e) {
      console.error(LOG + " Failed to parse configuration JSON (check for a missing comma or duplicate key):", e);
      return null;
    }
  }


  /* =====================================================================
     3.  DATA + TEMPLATE FETCH
     ===================================================================== */

  async function fetchProjectData(url) {
    var response = await fetch(url);

    if (!response.ok) {
      throw new Error("Network response was not OK - status " + response.status + " fetching " + url);
    }

    var data = await response.json();

    if (!Array.isArray(data)) {
      throw new Error(LOG + " Expected a JSON array but received: " + typeof data);
    }

    console.log(LOG + " Fetched " + data.length + " project record(s).");
    return data;
  }

  async function fetchTemplate(url) {
    var response = await fetch(url);

    if (!response.ok) {
      throw new Error("Network response was not OK - status " + response.status + " fetching template " + url);
    }

    return response.text();
  }


  /* =====================================================================
     4.  FILTER ENGINE + SORT
     ===================================================================== */

  /**
   * Applies an array of filter rules (AND logic). Use "PublishStatusID"
   * (not "PublishStatus", which is the text label) to filter on status.
   */
  function applyFilters(data, filters) {
    if (!filters || !Array.isArray(filters) || filters.length === 0) { return data; }

    return data.filter(function (project) {
      return filters.every(function (rule) { return evaluateRule(project, rule); });
    });
  }

  function evaluateRule(project, rule) {
    var projectValue = project[rule.field];
    var value        = rule.value;

    switch (rule.operator) {
      case "eq":       return projectValue == value;
      case "neq":      return projectValue != value;
      case "gt":       return projectValue >  value;
      case "gte":      return projectValue >= value;
      case "lt":       return projectValue <  value;
      case "lte":      return projectValue <= value;
      case "contains": return String(projectValue).toLowerCase().indexOf(String(value).toLowerCase()) !== -1;
      default:
        console.warn(LOG + " Unknown filter operator \"" + rule.operator + "\" - rule ignored.");
        return true;
    }
  }

  /** Newest first: Id descending. Returns a new array. */
  function sortProjects(data) {
    return data.slice().sort(function (a, b) {
      return (Number(b.Id) || 0) - (Number(a.Id) || 0);
    });
  }


  /* =====================================================================
     5.  CARD DECK RENDERER
     ===================================================================== */

  function renderCardDeck(projects, templateHtml, targetDiv, projectImageRootUrl) {

    targetDiv.innerHTML = "";

    if (projects.length === 0) {
      targetDiv.innerHTML =
        '<div class="alert alert-info">No renovation projects are available right now. Please check back soon.</div>';
      return;
    }

    var fragment     = document.createDocumentFragment();
    var deckWrapper  = extractDeckWrapper(templateHtml);
    var cardTemplate = extractCardTemplate(templateHtml);

    projects.forEach(function (project) {
      var record   = prepareRecord(project, projectImageRootUrl);
      var cardHtml = replaceTokens(cardTemplate, record);

      var temp = document.createElement("div");
      temp.innerHTML = cardHtml.trim();
      tidyImageSources(temp);

      while (temp.firstChild) {
        deckWrapper.appendChild(temp.firstChild);
      }
    });

    fragment.appendChild(deckWrapper);
    targetDiv.appendChild(fragment);

    console.log(LOG + " Rendered " + projects.length + " card(s) into #" + targetDiv.id + ".");
  }

  function extractDeckWrapper(html) {
    var doc     = new DOMParser().parseFromString(html, "text/html");
    var wrapper = doc.querySelector(".image-deck");

    if (!wrapper) {
      var fallback = document.createElement("div");
      fallback.className = "image-deck desktop-cols-3";
      return fallback;
    }

    return wrapper.cloneNode(false); // shallow clone - no children
  }

  function extractCardTemplate(html) {
    var doc  = new DOMParser().parseFromString(html, "text/html");
    var card = doc.querySelector(".image-card");

    if (!card) {
      throw new Error(LOG + " Could not find a .image-card element in the HTML template.");
    }

    return card.outerHTML;
  }


  /* =====================================================================
     6.  RECORD PREPARATION + TOKEN REPLACER
     ===================================================================== */

  function prepareRecord(project, projectImageRootUrl) {
    var record = {};

    Object.keys(project).forEach(function (key) {
      var value = project[key];
      record[key] = (typeof value === "string") ? value.trim() : value;
    });

    var root = !isBlank(record.S3ProjectRoot) ? record.S3ProjectRoot : projectImageRootUrl;
    if (root && !/\/$/.test(root)) { root += "/"; }
    record.S3ProjectRoot = root || "";

    if (typeof record.Folder === "string") {
      record.Folder = record.Folder.replace(/^\/+|\/+$/g, "");
    }

    IMAGE_FILENAME_FIELDS.forEach(function (field) {
      if (!isBlank(record[field])) { record[field] = encodeFileName(record[field]); }
    });

    if (isBlank(project.ThumbnailImage)) {
      console.warn(LOG + " Project Id " + project.Id + " has no ThumbnailImage.");
    }

    return record;
  }

  function encodeFileName(name) {
    var raw = String(name);
    try { raw = decodeURIComponent(raw); } catch (e) { /* not encoded - use as-is */ }
    return encodeURIComponent(raw);
  }

  function isBlank(value) {
    if (value === null || value === undefined) { return true; }
    if (typeof value === "string") { return value.trim() === ""; }
    return false;
  }

  function replaceTokens(template, data) {
    return template.replace(/\[([^\]]+)\]/g, function (match, key) {
      var value = data[key];
      if (value === null || value === undefined) { return ""; }
      return String(value);
    });
  }

  function tidyImageSources(container) {
    container.querySelectorAll("img[src]").forEach(function (img) {
      var src   = img.getAttribute("src");
      var fixed = src.replace(/([^:\/])\/{2,}/g, "$1/");
      if (fixed !== src) { img.setAttribute("src", fixed); }
    });
  }


  /* =====================================================================
     7.  UI HELPERS
     ===================================================================== */

  function showSpinner(targetDiv) {
    targetDiv.innerHTML =
      '<div class="d-flex justify-content-center align-items-center py-5">' +
        '<div class="spinner ripple-ring-spinner" role="status" aria-label="Loading Our Renovation Portfolio"></div>' +
      '</div>';
  }

  function showError(targetDiv) {
    targetDiv.innerHTML =
      '<div class="alert alert-warning d-flex align-items-center gap-2" role="alert">' +
        '<i class="fa fa-exclamation-triangle" aria-hidden="true"></i>' +
        '<span>Sorry, we cannot load our renovation portfolio right now. ' +
        'Please <a href="/contact" class="alert-link">Contact Us</a> for assistance.</span>' +
      '</div>';
  }

  function injectStylesheet(href) {
    if (document.querySelector('link[href="' + href + '"]')) { return; }

    var link  = document.createElement("link");
    link.rel  = "stylesheet";
    link.href = href;
    document.head.appendChild(link);
  }

})(); // end IIFE
