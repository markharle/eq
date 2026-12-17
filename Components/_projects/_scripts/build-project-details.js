/**
 * build-project-details.js
 * -----------------------------------------------------------------------
 * Renovation Project Component - DETAILS page
 * (www.ericquiner.com/dev-project-details?ProjectId=xx)
 *
 * Reads configuration from the <script type="application/json"
 * id="project-details-config"> block in the page header, extracts the
 * ProjectId querystring parameter, then fetches the projects JSON and all
 * HTML templates in parallel. The matching (published) project record is
 * used to replace [tokens] in each template, and each populated template
 * is injected into its own target div.
 *
 * Sections rendered (each maps a config "...TargetDivId" + "...HtmlUrl")
 * ---------------------------------------------------------------------
 *   hero            Always visible. If HeroImage is blank, the hero renders
 *                   without its background image (console warning logged).
 *   breadcrumb      Always visible.
 *   aag             At a Glance cards. Always visible; individual cards
 *                   hidden per the card-ID rule (see HIDE RULES below).
 *   details         REQUIRED. Always visible (AboutContent is required).
 *   beforeAfter     Hidden if BeforeImage OR AfterImage is blank. After
 *                   injection, initComparisonSlider() from
 *                   beforeAfterSlider.js is called on the new slider.
 *   projectGallery  Masonry gallery from ProjectGallery + ProjectGalleryFolder.
 *   designGallery   Masonry gallery from DesignGallery  + DesignGalleryFolder.
 *                   Each gallery is hidden if its list is missing/blank/"[]".
 *   googleMap       Hidden if Latitude OR Longitude is blank.
 *   portfolioCta    Always visible (also shown on the not-found page).
 *
 * HIDE RULES (applied generically to every template - no JS changes are
 * needed when you add new cards or optional blocks to a template)
 * ---------------------------------------------------------------------
 *   1. Sole-token wrapper (automatic, no template markup needed)
 *      Any element whose entire text content is a single [Token], and
 *      which contains no image/iframe/media, is removed when that JSON
 *      field is missing, null or blank. When wrappers are nested, the
 *      OUTERMOST qualifying element is removed, e.g. in
 *        <div class="teaser-box-dsm-reno"><p>[EQQuote]</p></div>
 *      the whole teaser box is removed, not just the <p>.
 *   2. At a Glance card-ID convention (per requirements item 7)
 *      Any .property-box element with an id is removed when the JSON
 *      field named by that id is missing, null or blank, e.g.
 *        <div id="TaxAbatement" class="property-box"> ... </div>
 *   3. Explicit opt-in (optional, for cases rules 1-2 don't cover)
 *      <div data-hide-if-empty="FieldA FieldB"> is removed when ANY of
 *      the listed fields is missing, null or blank.
 *
 * Failure handling ("not found")
 * ------------------------------
 * A missing/blank ProjectId, an ID not in the JSON, an ID excluded by the
 * config "filters" (e.g. unpublished), or a JSON/details-template fetch
 * failure all inject the notFoundHtmlUrl template into the details div
 * (plain-text fallback if that template can't be loaded). Every other
 * target div is cleared, EXCEPT the portfolio CTA, which still renders.
 *
 * Image path construction
 * -----------------------
 *   - Hero / Before-After / card images: built by the TEMPLATE from
 *     [S3ProjectRoot][Folder]/... tokens. S3ProjectRoot falls back to the
 *     config "projectImageRootUrl" if blank in the JSON, and is forced to
 *     end in "/". Folder has leading/trailing slashes stripped.
 *   - Gallery images: <GalleryFolder field> + "/" + <file name>, where the
 *     folder field is expected to be an ABSOLUTE S3 URL (requirements 9.4.2).
 *   - Image file-name fields (HeroImage, ThumbnailImage, BeforeImage,
 *     AfterImage, gallery file names) are URL-encoded, so names containing
 *     spaces, "+", "#" etc. resolve to the correct S3 object.
 *   - Accidental double slashes in a resolved <img src> path (for example
 *     "before-after-images/" followed by a template "/") are collapsed.
 *
 * Data normalisation
 * ------------------
 * All string values are trimmed before use, so a whitespace-only value
 * counts as blank and " 678 26th Street" renders as "678 26th Street".
 *
 * Configuration keys (see project-details-config.html)
 * ----------------------------------------------------
 *   jsonUrl, cssUrl, [bootstrapUrl], notFoundHtmlUrl, projectImageRootUrl,
 *   filters: [{ field, operator, value }]   (eq, neq, gt, gte, lt, lte, contains)
 *   detailsTargetDivId / detailsHtmlUrl          (required)
 *   heroTargetDivId / heroHtmlUrl
 *   breadcrumbTargetDivId / breadcrumbHtmlUrl
 *   aagTargetDivId / aagHtmlUrl
 *   beforeAfterSliderTargetDivId (or beforeAfterSliderDivId) / beforeAfterSliderHtmlUrl
 *   projectGalleryTargetDivId / projectGalleryHtmlUrl
 *   designGalleryTargetDivId / designGalleryHtmlUrl
 *   googleMapTargetDivId / googleMapHtmlUrl
 *   portfolioPageCtaTargetDivId (or portfolioPageCtaDivId) / portfolioPageCtaHtmlUrl
 *
 * URL querystring parameter
 * -------------------------
 *   ProjectId (falls back to projectId) - matches the JSON "Id" field.
 *   Example: /dev-project-details?ProjectId=46
 * -----------------------------------------------------------------------
 */

(function () {
  "use strict";

  var LOG = "[ProjectDetails]";

  /** JSON fields that hold a bare image FILE NAME (URL-encoded before use). */
  var IMAGE_FILENAME_FIELDS = ["HeroImage", "ThumbnailImage", "BeforeImage", "AfterImage"];

  /**
   * Optional sections. divKeys lists accepted config key names for the
   * target div id (first one present wins), so either naming style works.
   */
  var SECTION_DEFS = [
    { name: "hero",           divKeys: ["heroTargetDivId"],                                         urlKey: "heroHtmlUrl" },
    { name: "breadcrumb",     divKeys: ["breadcrumbTargetDivId"],                                   urlKey: "breadcrumbHtmlUrl" },
    { name: "aag",            divKeys: ["aagTargetDivId"],                                          urlKey: "aagHtmlUrl" },
    { name: "beforeAfter",    divKeys: ["beforeAfterSliderTargetDivId", "beforeAfterSliderDivId"],  urlKey: "beforeAfterSliderHtmlUrl" },
    { name: "projectGallery", divKeys: ["projectGalleryTargetDivId"],                               urlKey: "projectGalleryHtmlUrl" },
    { name: "designGallery",  divKeys: ["designGalleryTargetDivId"],                                urlKey: "designGalleryHtmlUrl" },
    { name: "googleMap",      divKeys: ["googleMapTargetDivId"],                                    urlKey: "googleMapHtmlUrl" },
    { name: "portfolioCta",   divKeys: ["portfolioPageCtaTargetDivId", "portfolioPageCtaDivId"],    urlKey: "portfolioPageCtaHtmlUrl" }
  ];

  /** Section name -> renderer(section, record). */
  var RENDERERS = {
    hero:           renderHero,
    breadcrumb:     renderStandard,
    aag:            renderStandard,
    beforeAfter:    renderBeforeAfter,
    projectGallery: function (s, r) { renderGallery(s, r, "ProjectGallery", "ProjectGalleryFolder", "project photo"); },
    designGallery:  function (s, r) { renderGallery(s, r, "DesignGallery",  "DesignGalleryFolder",  "design document"); },
    googleMap:      renderMap,
    portfolioCta:   renderStandard
  };


  /* =====================================================================
     1.  BOOTSTRAP - wait for DOM, then kick off the component
     ===================================================================== */
  document.addEventListener("DOMContentLoaded", initProjectDetails);

  async function initProjectDetails() {

    // -- 1a. Parse + validate the configuration block -----------------------
    var config = loadConfig("project-details-config");
    if (!config) { return; }

    if (!config.jsonUrl || !config.detailsTargetDivId || !config.detailsHtmlUrl) {
      console.error(
        LOG + " Configuration is missing one or more required fields: " +
        "jsonUrl, detailsTargetDivId, detailsHtmlUrl."
      );
      return;
    }

    // -- 1b. Inject CSS assets (non-blocking) --------------------------------
    if (config.bootstrapUrl) { injectStylesheet(config.bootstrapUrl); }
    if (config.cssUrl)       { injectStylesheet(config.cssUrl); }

    // -- 1c. Locate the required details div ---------------------------------
    var detailsDiv = document.getElementById(config.detailsTargetDivId);
    if (!detailsDiv) {
      console.error(LOG + " Target div #" + config.detailsTargetDivId + " not found in the DOM.");
      return;
    }

    // -- 1d. Resolve optional sections and start their template fetches ------
    // Optional template fetches never reject (they resolve to null), so a
    // single broken template only hides its own section.
    var sections = SECTION_DEFS
      .map(function (def) { return resolveSection(def, config); })
      .filter(Boolean);

    var notFoundPromise = config.notFoundHtmlUrl
      ? fetchTemplateSafe(config.notFoundHtmlUrl, "not-found")
      : Promise.resolve(null);

    // -- 1e. Read the ProjectId querystring parameter ------------------------
    var projectId = getProjectId();

    if (!projectId) {
      console.error(LOG + " ProjectId querystring parameter is missing or blank.");
      await handleNotFound(detailsDiv, sections, notFoundPromise, projectId);
      return;
    }

    // -- 1f. Fetch data + required details template --------------------------
    showSpinner(detailsDiv);

    var projectData, detailsTemplate;
    try {
      var required    = await Promise.all([fetchProjectData(config.jsonUrl), fetchTemplate(config.detailsHtmlUrl)]);
      projectData     = required[0];
      detailsTemplate = required[1];
    } catch (err) {
      console.error(LOG + " Failed to load project data or the details template:", err);
      await handleNotFound(detailsDiv, sections, notFoundPromise, projectId);
      return;
    }

    // -- 1g. Apply filters, then find the project ----------------------------
    var visibleProjects = applyFilters(projectData, config.filters);
    var project         = findProjectById(visibleProjects, projectId);

    if (!project) {
      if (findProjectById(projectData, projectId)) {
        console.error(LOG + " Project Id = " + projectId + " exists but is excluded by the config filters (e.g. not published).");
      } else {
        console.error(LOG + " No project found with Id = " + projectId + ".");
      }
      await handleNotFound(detailsDiv, sections, notFoundPromise, projectId);
      return;
    }

    var record = prepareRecord(project, config);

    // -- 1h. Render the required details block -------------------------------
    try {
      renderStandard({ name: "details", div: detailsDiv, templateHtml: detailsTemplate }, record);
    } catch (err) {
      console.error(LOG + " Failed to render the details block:", err);
    }

    // -- 1i. Render the optional sections (each isolated) --------------------
    var templates = await Promise.all(sections.map(function (s) { return s.templatePromise; }));

    sections.forEach(function (section, i) {
      section.templateHtml = templates[i];

      if (!section.templateHtml) {
        hideSection(section.div);   // template failed to load - warned already
        return;
      }

      try {
        RENDERERS[section.name](section, record);
      } catch (err) {
        console.error(LOG + " Failed to render the " + section.name + " section:", err);
        hideSection(section.div);
      }
    });

    console.log(LOG + " Rendered project " + record.Id + " (" + record.Name + ").");
  }


  /* =====================================================================
     2.  CONFIG / QUERYSTRING / SECTION RESOLUTION
     ===================================================================== */

  function loadConfig(scriptId) {
    var configEl = document.getElementById(scriptId);

    if (!configEl) {
      console.error(
        LOG + " Configuration block #" + scriptId + " not found. " +
        "Make sure the CONFIG code block is above the DISPLAY code blocks on the page."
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

  /** ProjectId, falling back to projectId. Returns a trimmed string or null. */
  function getProjectId() {
    var params = new URLSearchParams(window.location.search);
    var value  = params.get("ProjectId");
    if (value === null || value.trim() === "") { value = params.get("projectId"); }
    return (value && value.trim() !== "") ? value.trim() : null;
  }

  /**
   * Resolves one optional section from the config. Returns null (silently)
   * if the section isn't configured, or null + a warning if it is only
   * partly configured or its div isn't on the page.
   */
  function resolveSection(def, config) {
    var divId = null;
    for (var i = 0; i < def.divKeys.length; i++) {
      if (config[def.divKeys[i]]) { divId = config[def.divKeys[i]]; break; }
    }
    var url = config[def.urlKey];

    if (!divId && !url) { return null; }

    if (!divId || !url) {
      console.warn(LOG + " The " + def.name + " section is only partly configured " +
        "(needs " + def.divKeys[0] + " and " + def.urlKey + "). Section skipped.");
      return null;
    }

    var div = document.getElementById(divId);
    if (!div) {
      console.warn(LOG + " #" + divId + " is configured but not found in the DOM. " +
        "The " + def.name + " section will be skipped.");
      return null;
    }

    return { name: def.name, div: div, templatePromise: fetchTemplateSafe(url, def.name) };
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

  /** Like fetchTemplate(), but resolves to null instead of throwing. */
  async function fetchTemplateSafe(url, label) {
    try {
      return await fetchTemplate(url);
    } catch (err) {
      console.warn(LOG + " Could not load the " + label + " template - section will be hidden:", err);
      return null;
    }
  }


  /* =====================================================================
     4.  FILTERS + LOOKUP
     ===================================================================== */

  /** AND-combined filter rules - same engine as the other card-deck components. */
  function applyFilters(data, filters) {
    if (!filters || !Array.isArray(filters) || filters.length === 0) { return data; }

    return data.filter(function (item) {
      return filters.every(function (rule) { return evaluateRule(item, rule); });
    });
  }

  function evaluateRule(item, rule) {
    var itemValue = item[rule.field];
    var value     = rule.value;

    switch (rule.operator) {
      case "eq":       return itemValue == value;
      case "neq":      return itemValue != value;
      case "gt":       return itemValue >  value;
      case "gte":      return itemValue >= value;
      case "lt":       return itemValue <  value;
      case "lte":      return itemValue <= value;
      case "contains": return String(itemValue).toLowerCase().indexOf(String(value).toLowerCase()) !== -1;
      default:
        console.warn(LOG + " Unknown filter operator \"" + rule.operator + "\" - rule ignored.");
        return true;
    }
  }

  /** Loose equality so the querystring "46" matches the JSON number 46. */
  function findProjectById(data, id) {
    return data.find(function (p) { return p.Id == id; }) || null;
  }


  /* =====================================================================
     5.  RECORD PREPARATION
     ===================================================================== */

  /**
   * Returns a render-ready copy of the project record:
   *   - every string value trimmed
   *   - S3ProjectRoot falls back to config.projectImageRootUrl, ends in "/"
   *   - Folder has leading/trailing slashes stripped
   *   - image file-name fields URL-encoded
   */
  function prepareRecord(project, config) {
    var record = {};

    Object.keys(project).forEach(function (key) {
      var value = project[key];
      record[key] = (typeof value === "string") ? value.trim() : value;
    });

    var root = !isBlank(record.S3ProjectRoot) ? record.S3ProjectRoot : (config.projectImageRootUrl || "");
    if (root && !/\/$/.test(root)) { root += "/"; }
    record.S3ProjectRoot = root;

    if (typeof record.Folder === "string") {
      record.Folder = record.Folder.replace(/^\/+|\/+$/g, "");
    }

    IMAGE_FILENAME_FIELDS.forEach(function (field) {
      if (!isBlank(record[field])) { record[field] = encodeFileName(record[field]); }
    });

    return record;
  }

  /** URL-encodes a file name without double-encoding an already-encoded one. */
  function encodeFileName(name) {
    var raw = String(name);
    try { raw = decodeURIComponent(raw); } catch (e) { /* not encoded - use as-is */ }
    return encodeURIComponent(raw);
  }

  /** True for missing, null, undefined, whitespace-only strings and empty arrays. */
  function isBlank(value) {
    if (value === null || value === undefined) { return true; }
    if (typeof value === "string") { return value.trim() === ""; }
    if (Array.isArray(value))      { return value.length === 0; }
    return false;
  }


  /* =====================================================================
     6.  TEMPLATE PIPELINE  (hide rules -> token replacement -> DOM)
     ===================================================================== */

  /**
   * Turns a raw template into a populated, inert Document:
   *   1. parse the raw template
   *   2. remove elements per the HIDE RULES (needs the raw [tokens])
   *   3. serialise, replace [tokens], re-parse
   *   4. collapse accidental double slashes in <img src> paths
   */
  function renderTemplate(templateHtml, record) {
    var parser = new DOMParser();

    var templateDoc = parser.parseFromString(templateHtml, "text/html");
    applyHideRules(templateDoc, record);

    // DOMParser moves any <style> blocks into <head> - keep them.
    var html = templateDoc.head.innerHTML + templateDoc.body.innerHTML;

    var populatedDoc = parser.parseFromString(replaceTokens(html, record), "text/html");
    tidyImageSources(populatedDoc);
    return populatedDoc;
  }

  function applyHideRules(doc, record) {

    // Rule 3: explicit data-hide-if-empty="FieldA FieldB"
    doc.querySelectorAll("[data-hide-if-empty]").forEach(function (el) {
      var fields = el.getAttribute("data-hide-if-empty").split(/[\s,]+/).filter(Boolean);
      if (fields.some(function (f) { return isBlank(record[f]); })) { el.remove(); }
    });

    // Rule 2: At a Glance card-ID convention
    doc.querySelectorAll(".property-box[id]").forEach(function (el) {
      if (isBlank(record[el.id])) { el.remove(); }
    });

    // Rule 1: sole-token wrappers (outermost qualifying element only)
    var toRemove = [];
    doc.body.querySelectorAll("*").forEach(function (el) {
      var field = soleTokenOf(el);
      if (!field) { return; }

      var parent = el.parentElement;
      if (parent && parent !== doc.body && soleTokenOf(parent)) { return; } // parent handles it

      if (isBlank(record[field])) { toRemove.push(el); }
    });
    toRemove.forEach(function (el) { el.remove(); });
  }

  var SOLE_TOKEN_RE  = /^\[([^\[\]]+)\]$/;
  var MEDIA_SELECTOR = "img,iframe,video,audio,svg,picture,object,embed,canvas,input,textarea,select";

  /** Field name if el's whole text is one [Token] and it holds no media, else null. */
  function soleTokenOf(el) {
    if (el.matches(MEDIA_SELECTOR + ",script,style")) { return null; }
    var match = el.textContent.trim().match(SOLE_TOKEN_RE);
    if (!match) { return null; }
    if (el.querySelector(MEDIA_SELECTOR)) { return null; }
    return match[1];
  }

  /**
   * Replaces every [FieldName] with the matching value. Missing/null
   * fields become "". HTML-valued fields (AboutContent, investDSM) are
   * inserted as HTML, as in the earlier components.
   */
  function replaceTokens(template, data) {
    return template.replace(/\[([^\]]+)\]/g, function (match, key) {
      var value = data[key];
      if (value === null || value === undefined) { return ""; }
      return String(value);
    });
  }

  /** ".../46/before-after-images//x.jpg" -> ".../46/before-after-images/x.jpg" */
  function tidyImageSources(doc) {
    doc.querySelectorAll("img[src]").forEach(function (img) {
      var src   = img.getAttribute("src");
      var fixed = src.replace(/([^:\/])\/{2,}/g, "$1/");
      if (fixed !== src) { img.setAttribute("src", fixed); }
    });
  }

  /** Moves a populated Document's content (incl. <style>/<link>) into target. */
  function injectDocument(target, doc) {
    target.innerHTML = "";

    Array.prototype.slice.call(doc.head.children).forEach(function (el) {
      if (el.tagName === "STYLE" || el.tagName === "LINK") { target.appendChild(el); }
    });

    while (doc.body.firstChild) {
      target.appendChild(doc.body.firstChild);
    }
  }

  function showSection(div) { div.style.display = ""; }

  function hideSection(div) {
    div.innerHTML     = "";
    div.style.display = "none";
  }


  /* =====================================================================
     7.  SECTION RENDERERS
     ===================================================================== */

  /** Token replacement + hide rules, then inject. Used by most sections. */
  function renderStandard(section, record) {
    injectDocument(section.div, renderTemplate(section.templateHtml, record));
    showSection(section.div);
  }

  /**
   * The hero is ALWAYS rendered so the page layout stays correct. If
   * HeroImage is blank, the background <img> is removed (rather than left
   * pointing at the bare folder URL), so there is no 404 request and no
   * broken-image icon or alt text showing behind the overlay. The Content
   * Manager is expected to add the image before publishing.
   */
  function renderHero(section, record) {
    renderStandard(section, record);

    if (isBlank(record.HeroImage)) {
      console.warn(LOG + " HeroImage is blank - hero rendered without a background image.");
      section.div.querySelectorAll(".custom-hero-bg img").forEach(function (img) { img.remove(); });
    }
  }

  function renderMap(section, record) {
    if (isBlank(record.Latitude) || isBlank(record.Longitude)) {
      console.log(LOG + " Latitude/Longitude is blank - map hidden.");
      hideSection(section.div);
      return;
    }
    renderStandard(section, record);
  }

  function renderBeforeAfter(section, record) {
    if (isBlank(record.BeforeImage) || isBlank(record.AfterImage)) {
      console.log(LOG + " BeforeImage or AfterImage is blank - before/after slider hidden.");
      hideSection(section.div);
      return;
    }
    renderStandard(section, record);
    initBeforeAfterSlider(section.div);
  }

  /**
   * Starts the slider from beforeAfterSlider.js on the injected markup.
   * That script defines a global initComparisonSlider(container); because
   * our markup arrives after an async fetch, its own page-load init can't
   * see it, so we call the function ourselves.
   */
  function initBeforeAfterSlider(container) {
    var slider = container.querySelector(".comparison-slider");
    if (!slider) {
      console.warn(LOG + " No .comparison-slider element found in the before/after template.");
      return;
    }

    function start() {
      if (typeof window.initComparisonSlider !== "function") { return false; }
      if (slider.getAttribute("data-slider-ready") === "true") { return true; }
      window.initComparisonSlider(slider);
      slider.setAttribute("data-slider-ready", "true");
      console.log(LOG + " Before/after slider initialised.");
      return true;
    }

    if (start()) { return; }

    // Library not available yet (e.g. script tag order changed) - retry once on window load.
    if (document.readyState === "complete") {
      console.warn(LOG + " initComparisonSlider() not found - is beforeAfterSlider.js loaded?");
    } else {
      window.addEventListener("load", function () {
        if (!start()) { console.warn(LOG + " initComparisonSlider() not found - is beforeAfterSlider.js loaded?"); }
      }, { once: true });
    }
  }


  /* =====================================================================
     8.  IMAGE GALLERY RENDERER  (Project Gallery + Design Gallery)
     ===================================================================== */

  /**
   * Builds a masonry gallery into the section's .gallery-grid, or hides
   * the section when the list field is missing, blank or "[]".
   *
   * @param {object} section      - { name, div, templateHtml }
   * @param {object} record       - prepared project record
   * @param {string} listField    - "ProjectGallery" | "DesignGallery"
   * @param {string} folderField  - "ProjectGalleryFolder" | "DesignGalleryFolder"
   * @param {string} label        - used in image alt text
   */
  function renderGallery(section, record, listField, folderField, label) {

    var images = parseImageList(record[listField]);
    if (images.length === 0) {
      console.log(LOG + " " + listField + " has no images - section hidden.");
      hideSection(section.div);
      return;
    }

    var folder = record[folderField];
    if (isBlank(folder)) {
      console.warn(LOG + " " + listField + " has images but " + folderField + " is blank - section hidden.");
      hideSection(section.div);
      return;
    }

    folder = String(folder);
    if (!/^https?:\/\//i.test(folder)) {
      console.warn(LOG + " " + folderField + " is not an absolute URL (\"" + folder + "\"). Images may not load.");
    }
    if (!/\/$/.test(folder)) { folder += "/"; }

    injectDocument(section.div, renderTemplate(section.templateHtml, record));

    var grid = section.div.querySelector(".gallery-grid");
    if (!grid) {
      console.warn(LOG + " No .gallery-grid found in the " + section.name + " template - appending one.");
      grid = document.createElement("div");
      grid.className = "gallery-grid";
      section.div.appendChild(grid);
    }
    grid.innerHTML = "";

    // Per-gallery ID prefix keeps the two galleries' lightboxes separate,
    // e.g. "project-gallery-img-0" vs "design-gallery-img-0".
    var idPrefix = (section.div.id || section.name) + "-img-";
    var total    = images.length;

    images.forEach(function (fileName, i) {
      var src = folder + encodeFileName(fileName);
      var alt = (record.Name || "Project") + " " + label + " " + (i + 1);
      grid.appendChild(buildGalleryItem(src, alt, i, total, idPrefix));
    });

    showSection(section.div);
    initLightboxControls(section.div);

    console.log(LOG + " Built " + section.name + " with " + total + " image(s).");
  }

  /** Accepts a stringified JSON array ("[\"a.jpg\"]") or a native array. */
  function parseImageList(raw) {
    var list = [];

    if (Array.isArray(raw)) {
      list = raw;
    } else if (typeof raw === "string" && raw.trim() !== "") {
      try {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) { list = parsed; }
        else { console.warn(LOG + " Gallery field is not a JSON array:", raw); }
      } catch (e) {
        console.warn(LOG + " Could not parse gallery field:", raw, e);
      }
    }

    return list
      .map(function (x) { return (typeof x === "string") ? x.trim() : ""; })
      .filter(function (x) { return x !== ""; });
  }

  /** Same markup as the School gallery, with prefixed lightbox IDs. */
  function buildGalleryItem(src, alt, i, total, idPrefix) {
    var lightboxId = idPrefix + i;

    var item = el("div", { "class": "gallery-item" });

    var thumbLink = el("a", { href: "#", "class": "gallery-thumb-link", "data-lightbox": "open", "data-target": lightboxId });
    thumbLink.appendChild(el("img", { src: src, alt: alt, "class": "gallery-thumb", loading: "lazy" }));
    item.appendChild(thumbLink);

    var lightbox = el("div", {
      id: lightboxId, "class": "gallery-lightbox", role: "dialog",
      "aria-modal": "true", "aria-label": "Image " + (i + 1) + " of " + total
    });

    var close = el("a", { href: "#", "class": "gallery-lightbox__close", "data-lightbox": "close", "aria-label": "Close lightbox" });
    close.innerHTML = "&times;";
    lightbox.appendChild(close);

    if (i > 0) {
      var prev = el("a", { href: "#", "class": "gallery-lightbox__prev", "data-lightbox": "prev", "data-target": idPrefix + (i - 1), "aria-label": "Previous image" });
      prev.innerHTML = "&#10094;";
      lightbox.appendChild(prev);
    }

    if (i < total - 1) {
      var next = el("a", { href: "#", "class": "gallery-lightbox__next", "data-lightbox": "next", "data-target": idPrefix + (i + 1), "aria-label": "Next image" });
      next.innerHTML = "&#10095;";
      lightbox.appendChild(next);
    }

    var counter = el("span", { "class": "gallery-lightbox__counter" });
    counter.textContent = (i + 1) + " / " + total;
    lightbox.appendChild(counter);

    lightbox.appendChild(el("img", { src: src, alt: alt, "class": "gallery-lightbox__img", loading: "lazy" }));
    item.appendChild(lightbox);

    return item;
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    Object.keys(attrs).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    return node;
  }


  /* =====================================================================
     9.  LIGHTBOX CONTROLLER  (one instance per gallery container)
     ===================================================================== */

  function initLightboxControls(container) {

    if (container._lightboxClickHandler) {
      container.removeEventListener("click", container._lightboxClickHandler);
    }
    if (container._lightboxKeyHandler) {
      document.removeEventListener("keydown", container._lightboxKeyHandler);
    }

    container._lightboxClickHandler = function (e) {
      var link = e.target.closest ? e.target.closest("[data-lightbox]") : null;
      if (!link || !container.contains(link)) { return; }

      e.preventDefault();

      var action = link.getAttribute("data-lightbox");
      if (action === "close") {
        closeLightbox(container);
      } else {
        openLightbox(container, link.getAttribute("data-target"));
      }
    };

    // Esc closes; Left/Right arrows step through the open gallery.
    container._lightboxKeyHandler = function (e) {
      var open = container.querySelector(".gallery-lightbox.is-open");
      if (!open) { return; }

      if (e.key === "Escape") {
        closeLightbox(container);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        var step = open.querySelector(e.key === "ArrowLeft" ? "[data-lightbox='prev']" : "[data-lightbox='next']");
        if (step) { openLightbox(container, step.getAttribute("data-target")); }
      }
    };

    container.addEventListener("click", container._lightboxClickHandler);
    document.addEventListener("keydown", container._lightboxKeyHandler);
  }

  function openLightbox(container, lightboxId) {
    closeLightbox(container);
    var lightbox = document.getElementById(lightboxId);
    if (lightbox && container.contains(lightbox)) { lightbox.classList.add("is-open"); }
  }

  function closeLightbox(container) {
    var open = container.querySelector(".gallery-lightbox.is-open");
    if (open) { open.classList.remove("is-open"); }
  }


  /* =====================================================================
     10.  NOT FOUND + UI HELPERS
     ===================================================================== */

  /**
   * Shows the not-found template in the details div, clears every other
   * section, and still renders the portfolio CTA (if its template loaded).
   */
  async function handleNotFound(detailsDiv, sections, notFoundPromise, requestedId) {
    var notFoundTemplate = await notFoundPromise;
    showNotFound(detailsDiv, notFoundTemplate, requestedId);

    for (var i = 0; i < sections.length; i++) {
      var section = sections[i];

      if (section.name === "portfolioCta") {
        section.templateHtml = await section.templatePromise;
        if (section.templateHtml) {
          try { renderStandard(section, {}); } catch (e) { hideSection(section.div); }
        } else {
          hideSection(section.div);
        }
      } else {
        hideSection(section.div);
      }
    }
  }

  /** [requestedId] is available to the not-found template (HTML-escaped). */
  function showNotFound(targetDiv, notFoundTemplate, requestedId) {
    targetDiv.style.display = "";

    if (notFoundTemplate) {
      targetDiv.innerHTML = replaceTokens(notFoundTemplate, { requestedId: escapeHtml(requestedId || "") });
      return;
    }

    targetDiv.innerHTML =
      '<div class="alert alert-warning d-flex align-items-center gap-2" role="alert">' +
        '<i class="fa fa-exclamation-triangle" aria-hidden="true"></i>' +
        '<span>Sorry, we cannot locate this project\'s information. ' +
        'Please <a href="/contact" class="alert-link">Contact Us</a> for assistance.</span>' +
      '</div>';
  }

  function showSpinner(targetDiv) {
    targetDiv.innerHTML =
      '<div class="d-flex justify-content-center align-items-center py-5">' +
        '<div class="spinner ripple-ring-spinner" role="status" aria-label="Loading details..."></div>' +
      '</div>';
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function injectStylesheet(href) {
    if (document.querySelector('link[href="' + href + '"]')) { return; }

    var link  = document.createElement("link");
    link.rel  = "stylesheet";
    link.href = href;
    document.head.appendChild(link);
  }

})(); // end IIFE
