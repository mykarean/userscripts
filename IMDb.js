// ==UserScript==
// @name            IMDb with additional ratings
// @description     Adds additional ratings (TMDB, Douban, Metacritic, Rotten Tomatoes, MyAnimeList) to imdb.com for movies and series. These can be activated or deactivated individually in the extension's configuration menu, which is accessible via the Tampermonkey menu. The extension also allows you to copy movie metadata by simply clicking on the runtime below the movie title. It also shows user reviews in full and the five best rated movies and series on person pages.
// @version         20261230
// @author          mykarean
// @icon            http://imdb.com/favicon.ico
// @match           https://*.imdb.com/title/*
// @match           https://*.imdb.com/*/title/*
// @match           https://*.imdb.com/name/*
// @match           https://*.imdb.com/*/name/*
// @connect         api.themoviedb.org
// @connect         api.douban.com
// @connect         wikidata.org
// @connect         metacritic.com
// @connect         rottentomatoes.com
// @connect         jikan.moe
// @connect         myanimelist.net
// @grant           GM_getValue
// @grant           GM_setValue
// @grant           GM_addStyle
// @grant           GM_xmlhttpRequest
// @grant           GM_registerMenuCommand
// @run-at          document-start
// @compatible      chrome
// @license         GPL3
// ==/UserScript==

"use strict";

// -----------------------------------------------------------------------------------------------------
// Config/Requirements
// -----------------------------------------------------------------------------------------------------

const RATING_SOURCE_OPTIONS = ["TMDB", "Douban", "Metacritic", "Rotten Tomatoes", "My Anime List"];
const imdbId = window.location.pathname.match(/title\/(tt\d+)/)?.[1];
// only the main page of a person, not sub pages like /bio or /mediaviewer
// (a function, because IMDb can change the page without reloading it)
const getNameId = () => window.location.pathname.match(/\/name\/(nm\d+)\/?$/)?.[1];
// the labels are in TEXTS
const EXTRA_OPTIONS = ["fullReviews", "topMovies", "topSeries"];
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:150.0) Gecko/20100101 Firefox/150.0";
const UNDEFINED_VALUE = "X";
const INITIAL_VALUE = 0;

// Timeouts in milliseconds
const TIMEOUT_GM_XMLHTTP_REQUEST = 10000;
const WARN_TIMER_DELAY = 5000;
// Max pixel height before title font size is reduced to fit a single line
const TITLE_MAX_HEIGHT = 58;
// Set to true to also log raw API/crawl response objects alongside structured badge data
const VERBOSE_LOGGING = false;

function getTitleElement() {
    return document.querySelector('[data-testid="hero__pageTitle"]');
}
function getMainTitle() {
    return getTitleElement()?.textContent;
}
function getOriginalTitle() {
    const originalTitle = document.querySelector('[data-testid="hero__pageTitle"] ~ div')?.textContent?.match(/^.*:\ (.*)/)?.[1];
    // Unicode normalisation and removal of diacritical characters to improve search on other pages
    return originalTitle?.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

GM_registerMenuCommand("Configuration", configurationMenu, "c");

// Apply GM_xmlhttpRequest wrapper to fix redirect handling in background requests (thumbnail search, prefetch) without affecting page scripts. Requires Tampermonkey 5.3.2+ for redirect control support.
(() => {
    // https://github.com/Tampermonkey/tampermonkey/issues/2215
    /* global GM_info, GM_xmlhttpRequest, GM */

    const HAS_GM = typeof GM !== "undefined";
    const NEW_GM = ((scope, GM) => {
        // Check if running in Tampermonkey and if version supports redirect control
        if (GM_info.scriptHandler !== "Tampermonkey" || compareVersions(GM_info.version, "5.3.2") < 0) return;

        // Backup original functions
        const GM_xmlhttpRequestOrig = GM_xmlhttpRequest;
        const GM_xmlHttpRequestOrig = GM.xmlHttpRequest;

        function compareVersions(v1, v2) {
            const parts1 = v1.split(".").map(Number);
            const parts2 = v2.split(".").map(Number);
            const length = Math.max(parts1.length, parts2.length);

            for (let i = 0; i < length; i++) {
                const num1 = parts1[i] || 0;
                const num2 = parts2[i] || 0;

                if (num1 > num2) return 1;
                if (num1 < num2) return -1;
            }
            return 0;
        }

        // Wrapper for GM_xmlhttpRequest
        function GM_xmlhttpRequestWrapper(odetails) {
            // If redirect is manually set, simply pass odetails to the original function
            if (odetails.redirect !== undefined) {
                return GM_xmlhttpRequestOrig(odetails);
            }

            // Warn if onprogress is used with settings incompatible with fetch mode used in background
            if (odetails.onprogress || odetails.fetch === false) {
                console.warn("Fetch mode does not support onprogress in the background.");
            }

            const { onload, onloadend, onerror, onabort, ontimeout, ...details } = odetails;

            // Set redirect to manual and handle redirects
            const handleRedirects = (initialDetails) => {
                const request = GM_xmlhttpRequestOrig({
                    ...initialDetails,
                    redirect: "manual",
                    onload: (response) => {
                        if (response.status >= 300 && response.status < 400) {
                            const m = response.responseHeaders.match(/Location:\s*(\S+)/i);
                            // Follow redirect manually
                            const redirectUrl = m && m[1];
                            if (redirectUrl) {
                                const absoluteUrl = new URL(redirectUrl, initialDetails.url).href;
                                handleRedirects({ ...initialDetails, url: absoluteUrl });
                                return;
                            }
                        }

                        if (onload) onload.call(this, response);
                        if (onloadend) onloadend.call(this, response);
                    },
                    onerror: function (response) {
                        if (onerror) onerror.call(this, response);
                        if (onloadend) onloadend.call(this, response);
                    },
                    onabort: function (response) {
                        if (onabort) onabort.call(this, response);
                        if (onloadend) onloadend.call(this, response);
                    },
                    ontimeout: function (response) {
                        if (ontimeout) ontimeout.call(this, response);
                        if (onloadend) onloadend.call(this, response);
                    },
                });
                return request;
            };

            return handleRedirects(details);
        }

        // Wrapper for GM.xmlHttpRequest
        function GM_xmlHttpRequestWrapper(odetails) {
            let abort;

            const p = new Promise((resolve, reject) => {
                const { onload, ontimeout, onerror, ...send } = odetails;

                send.onerror = function (r) {
                    if (onerror) {
                        resolve(r);
                        onerror.call(this, r);
                    } else {
                        reject(r);
                    }
                };
                send.ontimeout = function (r) {
                    if (ontimeout) {
                        // See comment above
                        resolve(r);
                        ontimeout.call(this, r);
                    } else {
                        reject(r);
                    }
                };
                send.onload = function (r) {
                    resolve(r);
                    if (onload) onload.call(this, r);
                };

                const a = GM_xmlhttpRequestWrapper(send).abort;
                if (abort === true) {
                    a();
                } else {
                    abort = a;
                }
            });

            p.abort = () => {
                if (typeof abort === "function") {
                    abort();
                } else {
                    abort = true;
                }
            };

            return p;
        }

        // Export wrappers
        GM_xmlhttpRequest = GM_xmlhttpRequestWrapper;
        scope.GM_xmlhttpRequestOrig = GM_xmlhttpRequestOrig;

        const gopd = Object.getOwnPropertyDescriptor(GM, "xmlHttpRequest");
        if (gopd && gopd.configurable === false) {
            return {
                __proto__: GM,
                xmlHttpRequest: GM_xmlHttpRequestWrapper,
                xmlHttpRequestOrig: GM_xmlHttpRequestOrig,
            };
        } else {
            GM.xmlHttpRequest = GM_xmlHttpRequestWrapper;
            GM.xmlHttpRequestOrig = GM_xmlHttpRequestOrig;
        }
    })(this, HAS_GM ? GM : {});

    if (HAS_GM && NEW_GM) GM = NEW_GM;
})();

// -----------------------------------------------------------------------------------------------------
// General Functions
// -----------------------------------------------------------------------------------------------------

async function addCss() {
    if (!document.getElementById("custom-css-style")) {
        GM_addStyle(`
            /* all Badges */
            .rating-bar__base-button {
                margin-right: 0 !important;
            }

            /* added Badges */
            span[data-testid="hero-rating-bar__aggregate-rating"],
            .rating-bar__base-button > .ipc-btn {
                padding: 2px 3px;
                border-radius: 5px !important;
            }
            span[data-testid=hero-rating-bar__aggregate-rating] {
                margin: 0 3px;
                background-color: rgba(255, 255, 255, 0.08);
            }
            /* format rating content */
            span[data-testid=hero-rating-bar__aggregate-rating] .ipc-btn__text > div > div {
                 align-items: center;
                 padding-right: 0;
            }
            span[data-testid=hero-rating-bar__aggregate-rating] div[data-testid=hero-rating-bar__aggregate-rating__score] > span:nth-child(1) {
                padding-right: 0;
            }
            [data-testid=hero-rating-bar__aggregate-rating] div[data-testid=hero-rating-bar__aggregate-rating__score] > span:nth-child(1) {
                letter-spacing: -0.4px;
            }
            /* remove /10 */
            span[data-testid=hero-rating-bar__aggregate-rating] div[data-testid=hero-rating-bar__aggregate-rating__score] > span:nth-child(2) {
                display: none;
            }
            /* vote count */
            span[data-testid=hero-rating-bar__aggregate-rating] .ipc-btn__text > div > div > div {
                letter-spacing: -0.2px;
            }

            /* IMDb Badges */
            [data-testid="hero-rating-bar__popularity"],
            [data-testid="hero-rating-bar__user-rating"] {
                padding-left: 0 !important;
                padding-right: 0 !important;
            }
            [data-testid="hero-rating-bar__popularity__score"] {
                letter-spacing: -0.3px !important;
            }

            /* Badge Header */
            .rating-bar__base-button > div {
                letter-spacing: unset;
            }
            span.rating-bar__base-button[myanimelist] > div,
            span.rating-bar__base-button[rottentomatoes] > div {
                letter-spacing: -0.5px;
            }
            
            /* for badges without rating data */
            .disabled-anchor {
                cursor: default !important;
            }
            .disabled-anchor:before {
                background: unset !important;
            }

            /* notification bubbles */
            span.rating-bar__base-button {
                position: relative;
            }
            .rating-badge-error,
            .rating-badge-warning {
                position: absolute;
                top: -5px;
                right: -5px;
                width: 14px;
                height: 14px;
                border-radius: 50%;
                font-size: 9px;
                font-weight: bold;
                color: white;
                display: flex;
                align-items: center;
                justify-content: center;
                cursor: help;
                z-index: 1;
                line-height: 1;
            }
            .rating-badge-error { background-color: #c0392b; }
            .rating-badge-warning { background-color: #e67e22; }

            /* title if line break */
            span.hero__primary-text {
                line-height: 40px;
                display: block;
            }
        `).setAttribute("id", "custom-css-style");
    }
    const imdbRatingName = document.querySelector('div[data-testid="hero-rating-bar__aggregate-rating"] > div');
    if (imdbRatingName && imdbRatingName.textContent !== "IMDb") {
        imdbRatingName.textContent = "IMDb";
    }

    // more compact design for authors mode
    const authorsMode = await GM_getValue("authorsMode", false);
    if (authorsMode) {
        if (!document.getElementById("authors-custom-css-style")) {
            GM_addStyle(`
                /* remove star */
                div[data-testid=hero-rating-bar__aggregate-rating] .ipc-btn__text > div > div:first-child {
                    display: none;
                }
                /* center rating */
                div[data-testid=hero-rating-bar__aggregate-rating] div[data-testid=hero-rating-bar__aggregate-rating__score] {
                    align-self: center;
                }
                /* remove /10 */
                div[data-testid=hero-rating-bar__aggregate-rating] div[data-testid=hero-rating-bar__aggregate-rating__score] > span:nth-child(2) {
                    display: none;
                }
            `).setAttribute("id", "authors-custom-css-style");
        }
    }
}

// create the initial rating template
function createRatingBadge(ratingSource) {
    const ratingElementImdb = document.querySelector('div[data-testid="hero-rating-bar__aggregate-rating"]');

    if (!ratingElementImdb || document.querySelector(`span.rating-bar__base-button[${ratingSource}]`)) return null;

    function updateRatingElement(element, rating, voteCount) {
        let ratingElement = element.querySelector("div[data-testid=hero-rating-bar__aggregate-rating__score]");
        if (ratingElement) {
            ratingElement.querySelector("span").innerText = rating;
            ratingElement.nextSibling.nextSibling.innerText = voteCount; // skip separator text node to reach vote count
        }
    }

    const clonedRatingBadge = ratingElementImdb.cloneNode(true);
    clonedRatingBadge.setAttribute(ratingSource, "");
    clonedRatingBadge.childNodes[0].innerText = ratingSource;

    // disable link per default
    const clonedAnchor = clonedRatingBadge.querySelector("a");
    clonedAnchor.removeAttribute("href");
    clonedAnchor.classList.add("disabled-anchor");

    if (ratingSource === "Metacritic" || ratingSource === "RottenTomatoes") {
        const criticRatingElement = clonedRatingBadge.querySelector(
            "div[data-testid=hero-rating-bar__aggregate-rating__score]",
        )?.parentElement;

        if (!criticRatingElement) {
            console.error("Critic rating element not found");
            return null;
        }

        const criticRating = criticRatingElement.cloneNode(true);
        criticRating.classList.add("critic-rating");
        criticRatingElement.classList.add("user-rating");

        //  critic rating
        updateRatingElement(criticRating, INITIAL_VALUE, INITIAL_VALUE);
        criticRating.title = "Critics Rating";
        criticRating.style.cssText = `
        background-color: rgba(255, 255, 255, 0.1);
        padding-left: 2px;
        padding-right: 2px;
        margin-right: 4px;
        border-radius: 5px;
        `;
        clonedRatingBadge.querySelector("a > span > div > div").outerHTML = criticRating.outerHTML;

        // user rating
        updateRatingElement(clonedRatingBadge.querySelector(".user-rating"), INITIAL_VALUE, INITIAL_VALUE);
        clonedRatingBadge.querySelector(".user-rating").title = "User Rating";
    } else {
        updateRatingElement(clonedRatingBadge, INITIAL_VALUE, INITIAL_VALUE);
        clonedRatingBadge.querySelector("a > span > div > div").remove();
    }

    // convert div to span element, otherwise it will be removed from IMDb scripts
    const ratingElement = document.createElement("span");
    // Transfer all attributes from the cloned div element to the new span element
    for (let attr of clonedRatingBadge.attributes) {
        ratingElement.setAttribute(attr.name, attr.value);
    }
    // transfer the content of the cloned IMDb rating element to the new span element
    ratingElement.innerHTML = clonedRatingBadge.innerHTML;

    ratingElement.querySelector("a").style.opacity = "0.4";

    ratingElementImdb.insertAdjacentElement("beforebegin", ratingElement);

    fitTitleToSingleLine();

    return ratingElement;
}

function addErrorBubble(badge, message) {
    if (badge.querySelector(".rating-badge-error")) return;
    const bubble = document.createElement("span");
    bubble.className = "rating-badge-error";
    bubble.textContent = "!";
    bubble.title = message || "Error";
    badge.appendChild(bubble);
}

function addWarningBubble(badge, message) {
    if (badge.querySelector(".rating-badge-warning")) return;
    const bubble = document.createElement("span");
    bubble.className = "rating-badge-warning";
    bubble.textContent = "!";
    bubble.title = message || "Warning";
    badge.appendChild(bubble);
}

function gmErrorHandlers(reject, label) {
    return {
        onerror: (response) => {
            // response.error holds the reason from the userscript manager (e.g. domain not allowed via @connect)
            console.error(`${label}: Request Error.`, response?.error ?? response);
            reject("Request Error");
        },
        onabort: () => {
            console.error(`${label}: Request Aborted.`);
            reject("Request Aborted");
        },
        ontimeout: () => {
            console.error(`${label}: Request Timed Out.`);
            reject("Request Timed Out");
        },
    };
}

const badgeSelectors = {
    url: "a",
    generalRating: "div[data-testid=hero-rating-bar__aggregate-rating__score] > span",
    generalVoteCount: "div[data-testid=hero-rating-bar__aggregate-rating__score] + * + *",
    criticRating: ".critic-rating div[data-testid=hero-rating-bar__aggregate-rating__score] > span",
    criticVoteCount: ".critic-rating div[data-testid=hero-rating-bar__aggregate-rating__score] + * + *",
    userRating: ".user-rating div[data-testid=hero-rating-bar__aggregate-rating__score] > span",
    userVoteCount: ".user-rating div[data-testid=hero-rating-bar__aggregate-rating__score] + * + *",
};

// update the rating template with actual data
function updateRatingBadge(newRatingBadge, ratingData) {
    if (!newRatingBadge || !ratingData) return;

    newRatingBadge.querySelector("a").style.opacity = "1";

    if (ratingData.error && !ratingData.source) {
        newRatingBadge.querySelectorAll(badgeSelectors.generalRating).forEach((el) => (el.textContent = UNDEFINED_VALUE));
        newRatingBadge
            .querySelectorAll(badgeSelectors.generalVoteCount)
            .forEach((el) => (el.textContent = UNDEFINED_VALUE.toLowerCase()));
        addErrorBubble(newRatingBadge, ratingData.error);
        return;
    }

    function updateElement(selector, value, isVoteCount = false) {
        const element = newRatingBadge.querySelector(selector);

        if (!isVoteCount) {
            element.textContent = value !== undefined && value !== 0 ? value : UNDEFINED_VALUE;
        } else {
            element.textContent = value !== undefined && value !== 0 ? value : UNDEFINED_VALUE.toLowerCase();
        }
    }

    const anchor = newRatingBadge.querySelector(badgeSelectors.url);
    anchor.href = ratingData.url;
    anchor.classList.remove("disabled-anchor");

    if (ratingData.criticRating !== undefined || ratingData.userRating !== undefined) {
        updateElement(badgeSelectors.criticRating, ratingData.criticRating);
        updateElement(badgeSelectors.userRating, ratingData.userRating);
        updateElement(badgeSelectors.criticVoteCount, ratingData.criticVoteCount, true);
        updateElement(badgeSelectors.userVoteCount, ratingData.userVoteCount, true);
    } else {
        updateElement(badgeSelectors.generalRating, ratingData.rating);
        updateElement(badgeSelectors.generalVoteCount, ratingData.voteCount, true);
    }

    if (ratingData.error) addErrorBubble(newRatingBadge, ratingData.error);

    fitTitleToSingleLine();
}

// reduce titles font size to avoid line breaks
function fitTitleToSingleLine() {
    const element = document.querySelector('h1[data-testid="hero__pageTitle"] > span');
    if (!element) return;
    let fontSize = parseFloat(window.getComputedStyle(element).fontSize);

    while (element.offsetHeight >= TITLE_MAX_HEIGHT && fontSize >= 26) {
        fontSize -= 1;
        element.style.fontSize = `${fontSize}px`;
    }
}

async function addRatingBadge(sourceKey, getData, fallbackUrl) {
    const configured = await GM_getValue(sourceKey, true);
    if (!configured) return;

    const newRatingBadge = createRatingBadge(sourceKey);
    if (!newRatingBadge) return;

    const warnTimer = setTimeout(() => addWarningBubble(newRatingBadge, "Taking longer than usual..."), WARN_TIMER_DELAY);

    try {
        const ratingData = await getData();
        clearTimeout(warnTimer);
        newRatingBadge.querySelector(".rating-badge-warning")?.remove();
        const searchTitle = englishTitle ?? getOriginalTitle() ?? getMainTitle();
        updateRatingBadge(newRatingBadge, {
            ...ratingData,
            url: ratingData?.url ?? fallbackUrl(searchTitle),
        });
    } catch (e) {
        clearTimeout(warnTimer);
        newRatingBadge.querySelector(".rating-badge-warning")?.remove();
        updateRatingBadge(newRatingBadge, { error: String(e) });
    }
}

// -----------------------------------------------------------------------------------------------------
// TMDB
// Source:  TMDB API (api.themoviedb.org) · find-by-IMDb-ID endpoint
// Depends: IMDb ID (from URL)
// -----------------------------------------------------------------------------------------------------

let tmdbDataPromise = null;
let englishTitle = null;
async function getTmdbData() {
    const configured = await GM_getValue("TMDB", true);
    if (!configured) return;

    if (tmdbDataPromise) return tmdbDataPromise;

    const options = {
        method: "GET",
        signal: AbortSignal.timeout(30000),
        headers: {
            accept: "application/json",
            Authorization:
                "Bearer eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiIyMzc1ZGIzOTYwYWVhMWI1OTA1NWMwZmM3ZDcwYjYwZiIsInN1YiI6IjYwYmNhZTk0NGE0YmY2MDA1OWJhNWE1ZSIsInNjb3BlcyI6WyJhcGlfcmVhZCJdLCJ2ZXJzaW9uIjoxfQ.DU51juQWlAIIfZ2lK99b3zi-c5vgc4jAwVz5h2WjOP8",
        },
    };

    tmdbDataPromise = fetch(`https://api.themoviedb.org/3/find/${imdbId}?external_source=imdb_id`, options)
        .then(async (response) => {
            if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
            const data = await response.json();
            const result = data.movie_results[0] || data.tv_results[0];
            if (!result) return { source: "TMDB", rating: INITIAL_VALUE, voteCount: INITIAL_VALUE, url: null };
            englishTitle = result.title || result.name || null;
            const tmdbData = {
                source: "TMDB",
                rating: result.vote_average.toLocaleString(undefined, {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                }),
                voteCount: result.vote_count?.toLocaleString(),
                url: `https://www.themoviedb.org/${result.media_type}/${result.id}`,
            };
            console.log("TMDB:", tmdbData);
            if (VERBOSE_LOGGING) console.log("TMDB (raw):", result);
            return tmdbData;
        })
        .catch((error) => {
            console.error("Error fetching TMDb data:", error);
            return { source: "TMDB", rating: INITIAL_VALUE, voteCount: INITIAL_VALUE, url: null, error: error.message };
        });

    return tmdbDataPromise;
}

function addTmdbRatingBadge() {
    return addRatingBadge("TMDB", getTmdbData, (t) => `https://www.themoviedb.org/search?query=${t}`);
}

// -----------------------------------------------------------------------------------------------------
// Douban
// Source:  Douban API (api.douban.com) · movie search by IMDb ID
// Depends: IMDb ID (from URL)
// -----------------------------------------------------------------------------------------------------

let doubanDataPromise = null;
async function getDoubanData() {
    const configured = await GM_getValue("Douban", true);
    if (!configured) return;

    if (doubanDataPromise) return doubanDataPromise;

    const fetchFromDouban = (url, method = "GET", data = null) =>
        new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method,
                url,
                data,
                timeout: TIMEOUT_GM_XMLHTTP_REQUEST,
                headers: {
                    "Content-Type": "application/x-www-form-urlencoded; charset=utf8",
                    "User-Agent": USER_AGENT,
                },
                onload: (response) => {
                    try {
                        if (response.status >= 200 && response.status < 400) {
                            resolve(JSON.parse(response.responseText));
                        } else {
                            console.error(`Error getting ${url}:`, response.status, response.statusText);
                            resolve(null);
                        }
                    } catch (e) {
                        console.error(`Parse error for ${url}:`, e);
                        reject("Parse error");
                    }
                },
                ...gmErrorHandlers(reject, `Douban (${url})`),
            });
        });

    const getDoubanInfo = async () => {
        const data = await fetchFromDouban(
            `https://api.douban.com/v2/movie/imdb/${imdbId}`,
            "POST",
            "apikey=0ac44ae016490db2204ce0a042db2916",
        );
        if (data && data.alt && data.alt !== "N/A") {
            const url = data.alt.replace("/movie/", "/subject/") + "/";
            return { url, rating: data.rating, title: data.title };
        }
    };

    doubanDataPromise = (async () => {
        try {
            const result = await getDoubanInfo();
            if (!result) {
                return { source: "Douban", rating: INITIAL_VALUE, voteCount: INITIAL_VALUE, url: null };
            }

            const ratingRaw = result.rating.average;
            const rating =
                !isNaN(ratingRaw) && ratingRaw !== ""
                    ? Number(ratingRaw).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
                    : 0;
            const voteCountRaw = result.rating.numRaters;
            const voteCount = !isNaN(voteCountRaw) && voteCountRaw !== 0 ? Number(voteCountRaw).toLocaleString() : 0;

            const doubanData = { source: "Douban", rating, voteCount, url: result.url };
            console.log("Douban:", doubanData);
            if (VERBOSE_LOGGING) console.log("Douban (raw):", result);
            return doubanData;
        } catch (error) {
            console.error("Error fetching Douban data:", error);
            return {
                source: "Douban",
                rating: INITIAL_VALUE,
                voteCount: INITIAL_VALUE,
                url: null,
                error: error?.message ?? String(error),
            };
        }
    })();

    return doubanDataPromise;
}

function addDoubanRatingBadge() {
    return addRatingBadge("Douban", getDoubanData, (t) => `https://search.douban.com/movie/subject_search?search_text=${t}`);
}

// -----------------------------------------------------------------------------------------------------
// Wikidata (shared)
// Source:  Wikidata API (wikidata.org) · entity search + claims lookup
// Depends: IMDb ID (from URL)
// Provides: Metacritic ID (P1712), Rotten Tomatoes ID (P1258), MyAnimeList ID (P4086)
// -----------------------------------------------------------------------------------------------------

let wikidataPromise = null;
function getWikidataIds() {
    if (wikidataPromise) return wikidataPromise;

    // https://www.wikidata.org/w/api.php
    wikidataPromise = new Promise((resolve, reject) => {
        GM_xmlhttpRequest({
            method: "GET",
            timeout: TIMEOUT_GM_XMLHTTP_REQUEST,
            url: `https://www.wikidata.org/w/api.php?action=query&list=search&srsearch=haswbstatement:P345=${imdbId}&format=json&srnamespace=0`,
            onload: (response) => {
                try {
                    if (response.status < 200 || response.status >= 300) {
                        console.error(`getWikidataIds: HTTP ${response.status}`);
                        reject(`HTTP Error ${response.status}`);
                        return;
                    }
                    const entityId = JSON.parse(response.responseText).query?.search?.[0]?.title;
                    if (!entityId) {
                        resolve({ metacriticId: "", rottenTomatoesId: "", myAnimeListId: "" });
                        return;
                    }
                    GM_xmlhttpRequest({
                        method: "GET",
                        timeout: TIMEOUT_GM_XMLHTTP_REQUEST,
                        url: `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${entityId}&props=claims&format=json`,
                        onload: (r2) => {
                            try {
                                if (r2.status < 200 || r2.status >= 300) {
                                    console.error(`getWikidataIds: HTTP ${r2.status}`);
                                    reject(`HTTP Error ${r2.status}`);
                                    return;
                                }
                                const claims = JSON.parse(r2.responseText).entities?.[entityId]?.claims || {};
                                const ids = {
                                    metacriticId: claims.P1712?.[0]?.mainsnak?.datavalue?.value ?? "",
                                    rottenTomatoesId: claims.P1258?.[0]?.mainsnak?.datavalue?.value ?? "",
                                    myAnimeListId: claims.P4086?.[0]?.mainsnak?.datavalue?.value ?? "",
                                };
                                console.log("Wikidata:", { url: `https://www.wikidata.org/wiki/${entityId}`, ...ids });
                                resolve(ids);
                            } catch (e) {
                                console.error("getWikidataIds: Parse error.", e);
                                resolve({ metacriticId: "", rottenTomatoesId: "", myAnimeListId: "" });
                            }
                        },
                        ...gmErrorHandlers(reject, "Wikidata"),
                    });
                } catch (e) {
                    console.error("getWikidataIds: Parse error.", e);
                    resolve({ metacriticId: "", rottenTomatoesId: "", myAnimeListId: "" });
                }
            },
            ...gmErrorHandlers(reject, "Wikidata"),
        });
    });

    return wikidataPromise;
}

// -----------------------------------------------------------------------------------------------------
// Metacritic
// Source:  HTML crawling (metacritic.com) · critic and user score elements
// Depends: Wikidata → metacriticId (P1712)
// -----------------------------------------------------------------------------------------------------
// wikidata solution inspired by IMDb Scout Mod

let metacriticDataPromise = null;
async function getMetacriticData() {
    const configured = await GM_getValue("Metacritic", true);
    if (!configured) return;

    if (metacriticDataPromise) return metacriticDataPromise;

    function fetchMetacriticData(url) {
        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method: "GET",
                url: url,
                timeout: TIMEOUT_GM_XMLHTTP_REQUEST,
                headers: { "User-Agent": USER_AGENT },
                onload: (response) => {
                    try {
                        const parser = new DOMParser();
                        const result = parser.parseFromString(response.responseText, "text/html");

                        const parseRating = (ratingElement, voteSelector, divideByTen = false) => {
                            if (!ratingElement) return { rating: 0, voteCount: 0 };

                            const ratingText = ratingElement.textContent.trim();
                            let rating = !isNaN(ratingText) ? Number(ratingText) : 0;

                            if (divideByTen) {
                                rating = rating / 10;
                            }

                            // no fractions for 10 and 0
                            if (rating !== 10 && rating !== 0) {
                                rating = rating.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
                            }

                            const voteCountText = result.querySelector(voteSelector)?.textContent;
                            const voteCount = voteCountText
                                ? Number(voteCountText.match(/\d{1,3}(?:,\d{3})*/)[0].replace(/,/g, "")).toLocaleString()
                                : 0;

                            if (voteCount === 0) return { rating: 0, voteCount: 0 };

                            return { rating, voteCount };
                        };

                        const criticRatingElement = result.querySelector(
                            'div[data-testid="global-score-wrapper"]:has(a[href*="critic-reviews"]) span[data-testid="global-score-value"]',
                        );
                        const { rating: criticRating, voteCount: criticVoteCount } = parseRating(
                            criticRatingElement,
                            'a[data-testid="global-score-review-count-link"][href*="critic-reviews"]',
                            true,
                        );

                        const userRatingElement = result.querySelector(
                            'div[data-testid="global-score-wrapper"]:has(a[href*="user-reviews"]) span[data-testid="global-score-value"]',
                        );
                        const { rating: userRating, voteCount: userVoteCount } = parseRating(
                            userRatingElement,
                            'a[data-testid="global-score-review-count-link"][href*="user-reviews"]',
                            false,
                        );

                        const metacriticData = { source: "Metacritic", criticRating, userRating, criticVoteCount, userVoteCount, url };
                        console.log("Metacritic:", metacriticData);
                        resolve(metacriticData);
                    } catch (e) {
                        console.error("getMetacriticRatings: Parse error.", e);
                        resolve({
                            source: "Metacritic",
                            criticRating: INITIAL_VALUE,
                            userRating: INITIAL_VALUE,
                            criticVoteCount: INITIAL_VALUE,
                            userVoteCount: INITIAL_VALUE,
                            url,
                            error: "Parse error",
                        });
                    }
                },

                ...gmErrorHandlers(reject, "Metacritic"),
            });
        });
    }

    metacriticDataPromise = (async () => {
        const { metacriticId } = await getWikidataIds();
        if (metacriticId === "")
            return {
                source: "Metacritic",
                criticRating: INITIAL_VALUE,
                userRating: INITIAL_VALUE,
                criticVoteCount: INITIAL_VALUE,
                userVoteCount: INITIAL_VALUE,
                url: null,
            };
        return fetchMetacriticData(encodeURI(`https://www.metacritic.com/${metacriticId}`));
    })();

    return metacriticDataPromise;
}

function addMetacriticRatingBadge() {
    return addRatingBadge("Metacritic", getMetacriticData, (t) => `https://www.metacritic.com/search/${t}`);
}

// -----------------------------------------------------------------------------------------------------
// Rotten Tomatoes
// Source:  HTML crawling (rottentomatoes.com) · embedded JSON scorecard
// Depends: Wikidata → rottenTomatoesId (P1258)
// -----------------------------------------------------------------------------------------------------
// wikidata solution inspired by IMDb Scout Mod

let rottenTomatoesDataPromise = null;
async function getRottenTomatoesData() {
    const configured = await GM_getValue("RottenTomatoes", true);
    if (!configured) return;

    if (rottenTomatoesDataPromise) return rottenTomatoesDataPromise;

    function fetchRottenTomatoesData(url) {
        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method: "GET",
                url: url,
                timeout: TIMEOUT_GM_XMLHTTP_REQUEST,
                headers: { "User-Agent": USER_AGENT },
                onload: (response) => {
                    try {
                        const parser = new DOMParser();
                        const result = parser.parseFromString(response.responseText, "text/html");

                        const ratingDataElement = result.getElementById("media-scorecard-json");
                        const ratingData = JSON.parse(ratingDataElement.textContent);

                        const formatRating = (rawRating) => {
                            const rating = !isNaN(rawRating) ? Number(rawRating) / 10 : 0;
                            // no fractions for 10 and 0
                            return rating === 10 || rating === 0
                                ? rating
                                : rating.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
                        };

                        const formatVoteCount = (rawCount) => {
                            if (!rawCount) return 0;
                            const formattedCount = Number(String(rawCount).replace(/[^\d]/g, "")).toLocaleString();
                            return String(rawCount).includes("+") ? `${formattedCount}+` : formattedCount;
                        };

                        // RT replaced "score" with "scorePercent" (e.g. "83%"); keep "score" as fallback
                        const rawScore = (s) => parseInt(s?.scorePercent ?? s?.score, 10);
                        const criticRating = formatRating(rawScore(ratingData.criticsScore));
                        const userRating = formatRating(rawScore(ratingData.audienceScore));
                        const criticVoteCount = criticRating !== 0 ? formatVoteCount(ratingData.criticsScore.ratingCount) : 0;
                        const userVoteCount = userRating !== 0 ? formatVoteCount(ratingData.audienceScore.bandedRatingCount) : 0;

                        const rtData = { source: "RottenTomatoes", criticRating, userRating, criticVoteCount, userVoteCount, url };
                        console.log("RottenTomatoes:", rtData);
                        resolve(rtData);
                    } catch (e) {
                        console.error("getRottenTomatoesRatings: Parse error.", e);
                        resolve({
                            source: "RottenTomatoes",
                            criticRating: INITIAL_VALUE,
                            userRating: INITIAL_VALUE,
                            criticVoteCount: INITIAL_VALUE,
                            userVoteCount: INITIAL_VALUE,
                            url,
                            error: "Parse error",
                        });
                    }
                },
                ...gmErrorHandlers(reject, "RottenTomatoes"),
            });
        });
    }

    rottenTomatoesDataPromise = (async () => {
        const { rottenTomatoesId } = await getWikidataIds();
        if (rottenTomatoesId === "")
            return {
                source: "RottenTomatoes",
                criticRating: INITIAL_VALUE,
                userRating: INITIAL_VALUE,
                criticVoteCount: INITIAL_VALUE,
                userVoteCount: INITIAL_VALUE,
                url: null,
            };
        return fetchRottenTomatoesData(encodeURI(`https://www.rottentomatoes.com/${rottenTomatoesId}`));
    })();

    return rottenTomatoesDataPromise;
}

function addRottenTomatoesRatingBadge() {
    return addRatingBadge("RottenTomatoes", getRottenTomatoesData, (t) => `https://www.rottentomatoes.com/search?search=${t}`);
}

// -----------------------------------------------------------------------------------------------------
// MyAnimeList
// Source:  HTML crawling (myanimelist.net) · score and vote count of the anime page, Jikan API (jikan.moe) as backup
// Depends: Wikidata → myAnimeListId (P4086), fallback: myanimelist.net title search (title, release year, media type)
// -----------------------------------------------------------------------------------------------------
// wikidata solution inspired by IMDb Scout Mod

function fetchMyAnimeListPage(myAnimeListId) {
    return new Promise((resolve, reject) => {
        const url = `https://myanimelist.net/anime/${myAnimeListId}`;
        GM_xmlhttpRequest({
            method: "GET",
            url,
            timeout: TIMEOUT_GM_XMLHTTP_REQUEST,
            headers: { "User-Agent": USER_AGENT },
            onload: (response) => {
                if (response.status < 200 || response.status >= 300) {
                    reject(`HTTP Error ${response.status}`);
                    return;
                }
                const doc = new DOMParser().parseFromString(response.responseText, "text/html");
                const rating = parseFloat(doc.querySelector('[itemprop="ratingValue"]')?.textContent);
                const voteCount = parseInt(doc.querySelector('[itemprop="ratingCount"]')?.textContent);
                // no score yet (e.g. not aired)
                if (isNaN(rating) || rating <= 0) {
                    resolve({ source: "MyAnimeList", rating: INITIAL_VALUE, voteCount: INITIAL_VALUE, url });
                    return;
                }
                const malData = {
                    source: "MyAnimeList",
                    rating: rating.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
                    voteCount: isNaN(voteCount) ? undefined : voteCount.toLocaleString(),
                    url,
                };
                console.log("MyAnimeList:", malData);
                resolve(malData);
            },
            ...gmErrorHandlers(reject, `MyAnimeList (${url})`),
        });
    });
}

function fetchMyAnimeListDataFromJikan(myAnimeListId) {
    return new Promise((resolve, reject) => {
        const url = "https://api.jikan.moe/v4/anime/" + myAnimeListId;
        GM_xmlhttpRequest({
            method: "GET",
            timeout: TIMEOUT_GM_XMLHTTP_REQUEST,
            url: url,
            headers: { "User-Agent": USER_AGENT },
            onload: (response) => {
                try {
                    if (response.status !== 200) {
                        console.error(`MyAnimeList (Jikan): HTTP Error: ${response.status}`);
                        reject(`HTTP Error ${response.status}`);
                        return;
                    }
                    const result = JSON.parse(response.responseText);
                    const rating = result.data.score;
                    if (!isNaN(rating) && rating > 0) {
                        const malData = {
                            source: "MyAnimeList",
                            rating: Number(rating).toLocaleString(undefined, {
                                minimumFractionDigits: 1,
                                maximumFractionDigits: 1,
                            }),
                            voteCount: result.data.scored_by?.toLocaleString(),
                            url: result.data.url,
                        };
                        console.log("MyAnimeList (Jikan):", malData);
                        if (VERBOSE_LOGGING) console.log("MyAnimeList (raw):", result.data);
                        resolve(malData);
                    } else {
                        reject("Invalid rating");
                    }
                } catch (e) {
                    console.error("MyAnimeList (Jikan): Parse error.", e);
                    resolve({
                        source: "MyAnimeList",
                        rating: INITIAL_VALUE,
                        voteCount: INITIAL_VALUE,
                        url: `https://myanimelist.net/anime/${myAnimeListId}`,
                        error: "Parse error",
                    });
                }
            },
            ...gmErrorHandlers(reject, "MyAnimeList (Jikan)"),
        });
    });
}

function normalizeSearchString(string) {
    return string
        .replace(/Ô/g, "oo")
        .replace(/ô/g, "ou")
        .toLowerCase()
        .replace(/û/g, "uu")
        .replace(/[^a-z0-9\s]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function searchMyAnimeListItems(searchTitle) {
    return new Promise((resolve, reject) => {
        const url = `https://myanimelist.net/search/prefix.json?type=anime&keyword=${encodeURIComponent(searchTitle)}&v=1`;
        GM_xmlhttpRequest({
            method: "GET",
            url,
            timeout: TIMEOUT_GM_XMLHTTP_REQUEST,
            headers: { "User-Agent": USER_AGENT },
            onload: (response) => {
                try {
                    if (response.status < 200 || response.status >= 300) {
                        reject(`HTTP Error ${response.status}`);
                        return;
                    }
                    resolve(JSON.parse(response.responseText).categories?.find((c) => c.type === "anime")?.items ?? []);
                } catch (e) {
                    console.error("MyAnimeList search: Parse error.", e);
                    reject("Parse error");
                }
            },
            ...gmErrorHandlers(reject, `MyAnimeList search (${url})`),
        });
    });
}

function getImdbTypeAndYear() {
    const metaItems = getTitleElement()?.parentElement?.querySelector("ul")?.querySelectorAll("li");
    // If the text content type is an integer, it is a movie, otherwise it is a tv show.
    const type = isNaN(metaItems?.[0]?.textContent) ? "tv" : "movie";
    const year = parseInt(metaItems?.[type === "tv" ? 1 : 0]?.textContent);
    return { type, year };
}

// IMDb and MyAnimeList sometimes disagree on the release year by one (e.g. festival premieres), so a year off by one
// is accepted if it is the only candidate or its name matches one of the IMDb titles
function pickMyAnimeListMatch(items, type, year, titles) {
    const mediaTypes = type === "tv" ? ["TV", "ONA", "OVA"] : ["Movie"];
    const candidates = items.filter(
        (item) => mediaTypes.includes(item.payload?.media_type) && Math.abs((item.payload?.start_year ?? Infinity) - year) <= 1,
    );

    const exactMatch = candidates.find((item) => item.payload.start_year === year);
    if (exactMatch) return exactMatch;
    if (candidates.length === 1) return candidates[0];

    const normalizedTitles = titles.map(normalizeSearchString);
    return (
        candidates.find((item) => {
            const name = normalizeSearchString(item.name);
            return normalizedTitles.some((title) => name.includes(title) || title.includes(name));
        }) ?? null
    );
}

async function findMyAnimeListIdByTitle() {
    const { type, year } = getImdbTypeAndYear();
    if (isNaN(year)) return null;

    const titles = [getMainTitle(), getOriginalTitle()].filter(Boolean);
    for (const title of titles) {
        const match = pickMyAnimeListMatch(await searchMyAnimeListItems(title), type, year, titles);
        if (match) {
            console.log(`MyAnimeList: Search for "${title}" matched "${match.name}" (${match.id})`);
            return match.id;
        }
    }
    return null;
}

let myAnimeListDataPromise = null;
function getMyAnimeListData() {
    // to execute only once
    if (myAnimeListDataPromise) return myAnimeListDataPromise;

    myAnimeListDataPromise = (async () => {
        let myAnimeListId = "";
        try {
            ({ myAnimeListId } = await getWikidataIds());
        } catch (e) {
            console.error("MyAnimeList ID lookup via Wikidata failed, falling back to title search:", e);
        }

        if (!myAnimeListId) myAnimeListId = await findMyAnimeListIdByTitle();
        if (!myAnimeListId) {
            console.log("No anime data found.");
            return { source: "MyAnimeList", rating: INITIAL_VALUE, voteCount: INITIAL_VALUE, url: null };
        }

        try {
            return await fetchMyAnimeListPage(myAnimeListId);
        } catch (e) {
            console.warn("MyAnimeList: myanimelist.net failed, falling back to Jikan:", e);
            return fetchMyAnimeListDataFromJikan(myAnimeListId);
        }
    })();

    return myAnimeListDataPromise;
}

async function addMyAnimeListRatingBadge() {
    // only if genre is anime
    const genreAnime = document.querySelector(".ipc-chip-list__scroller")?.textContent.includes("Anime");
    if (!genreAnime) return;

    return addRatingBadge("MyAnimeList", getMyAnimeListData, (t) => `https://myanimelist.net/anime.php?q=${t}`);
}

// -----------------------------------------------------------------------------------------------------

let metadataAsText = "";
function collectMetadataForClipboard() {
    const title = document.querySelector("span.hero__primary-text")?.textContent;
    const genres = document.querySelector("div[data-testid='interests'] div.ipc-chip-list__scroller")?.childNodes;
    const additionalMetadataRuntime = document
        .querySelector('[data-testid="hero__pageTitle"]')
        ?.parentElement?.querySelector("ul li:last-of-type");
    const additionalMetadata = document.querySelector('[data-testid="hero__pageTitle"]')?.parentElement?.querySelectorAll("ul > li");

    // if click listener does not exist
    if (!document.querySelector(".collectMetadataForClipboardListener") && title) {
        if (genres && additionalMetadata && additionalMetadataRuntime) {
            if (metadataAsText === "") {
                // add title
                metadataAsText += `${title} | `;
                // collect additional metadata
                for (const element of additionalMetadata) metadataAsText += `${element.textContent} | `;
                // collect genres
                let iteration = genres?.length;
                for (const genre of genres) {
                    metadataAsText += genre.textContent;

                    // append "," as long as not last iteration
                    if (--iteration) metadataAsText += ", ";
                }
            }

            additionalMetadataRuntime.style.cursor = "pointer";
            additionalMetadataRuntime.addEventListener("click", function () {
                navigator.clipboard.writeText(metadataAsText);
            });

            // to know if click listener is still there
            additionalMetadataRuntime.classList.add("collectMetadataForClipboardListener");
        }
    }
}

// -----------------------------------------------------------------------------------------------------
// User reviews
// -----------------------------------------------------------------------------------------------------

/** User review cards on title and review pages: show the whole text and ignore clicks outside of links and buttons */
function adjustReviewCards() {
    const isReviewsPage = /\/reviews\/?$/.test(window.location.pathname);
    const card = isReviewsPage ? "main .ipc-list-card--span" : '[data-testid="UserReviews"] .ipc-list-card--span';

    GM_addStyle(`
        /* reviews below each other instead of side by side, with the whole text */
        [data-testid="user-reviews-summary-shoveler"] .ipc-shoveler__grid {
            grid-auto-columns: unset !important;
            grid-auto-flow: unset !important;
            row-gap: 12px !important;
            /* room for the shadows of the first and last card, which are cut off otherwise */
            padding-block: 4px 8px !important;
        }
        /* the negative margin was made up for by the cards' own margin: same distance to the heading as in other sections */
        [data-testid="user-reviews-summary-shoveler"] {
            margin-block: 16px 0 !important;
        }
        [data-testid="user-reviews-summary-shoveler"] .ipc-shoveler__grid > .ipc-list-card--span {
            margin-block: 0 !important;
        }
        [data-testid="user-reviews-summary-shoveler"] .ipc-html-content.ipc-html-content--base {
            display: block;
        }
        /* no pointer over the card and its text, links keep it */
        ${card}, ${card} .ipc-html-content, ${card} .ipc-html-content :not(a) { cursor: auto !important; }
    `);

    // the page with all reviews of a title cuts the texts off as well
    if (isReviewsPage) {
        GM_addStyle(`
            main .ipc-html-content.ipc-html-content--base {
                display: block;
            }
        `);
    }

    // one listener on the document also covers cards that are loaded or re-rendered later
    document.addEventListener("click", (event) => {
        if (event.target.closest?.(card) && !event.target.closest("a, button")) {
            event.preventDefault();
            event.stopPropagation();
        }
    }, true);
}

// -----------------------------------------------------------------------------------------------------
// Person pages: top 5 movies and series above "Known for"
// Source:  IMDb advanced title search (same origin) · embedded JSON of the result page
// Depends: IMDb name ID (from URL)
// -----------------------------------------------------------------------------------------------------

const TOP_COUNT = 5;
const TOP_LISTS = [
    { option: "topMovies", id: "TopMovies", types: "feature", text: "movies" },
    { option: "topSeries", id: "TopSeries", types: "tv_series,tv_miniseries", text: "series" },
];
// one entry per language of the IMDb interface
const TEXTS = {
    en: {
        movies: "Top 5 movies",
        series: "Top 5 series",
        votes: "votes",
        failed: "Could not be loaded, the heading links to the search.",
        ratingsTitle: "Which ratings should be displayed?",
        extrasTitle: "Extras (reload the page to apply)",
        fullReviews: "Full user reviews",
        topMovies: "Top 5 movies on person pages",
        topSeries: "Top 5 series on person pages",
        close: "Close",
    },
    de: {
        movies: "Top 5 Filme",
        series: "Top 5 Serien",
        votes: "Stimmen",
        failed: "Konnte nicht geladen werden, die Überschrift führt zur Suche.",
        ratingsTitle: "Welche Bewertungen sollen angezeigt werden?",
        extrasTitle: "Extras (Seite neu laden)",
        fullReviews: "Vollständige Nutzerrezensionen",
        topMovies: "Top 5 Filme auf Personenseiten",
        topSeries: "Top 5 Serien auf Personenseiten",
        close: "Schließen",
    },
    es: {
        movies: "Top 5 películas",
        series: "Top 5 series",
        votes: "votos",
        failed: "No se pudo cargar, el título enlaza a la búsqueda.",
        ratingsTitle: "¿Qué puntuaciones quieres mostrar?",
        extrasTitle: "Extras (recarga la página)",
        fullReviews: "Reseñas de usuarios completas",
        topMovies: "Top 5 películas en páginas de personas",
        topSeries: "Top 5 series en páginas de personas",
        close: "Cerrar",
    },
    fr: {
        movies: "Top 5 des films",
        series: "Top 5 des séries",
        votes: "votes",
        failed: "Chargement impossible, le titre mène à la recherche.",
        ratingsTitle: "Quelles notes faut-il afficher ?",
        extrasTitle: "Extras (recharger la page)",
        fullReviews: "Critiques des utilisateurs en entier",
        topMovies: "Top 5 des films sur les pages de personnes",
        topSeries: "Top 5 des séries sur les pages de personnes",
        close: "Fermer",
    },
    hi: {
        movies: "टॉप 5 फ़िल्में",
        series: "टॉप 5 सीरीज़",
        votes: "वोट",
        failed: "लोड नहीं हो सका, शीर्षक खोज पर ले जाता है।",
        ratingsTitle: "कौन-सी रेटिंग दिखाई जाएँ?",
        extrasTitle: "अतिरिक्त (लागू करने के लिए पेज रीलोड करें)",
        fullReviews: "उपयोगकर्ताओं की पूरी समीक्षाएँ",
        topMovies: "व्यक्ति पेजों पर टॉप 5 फ़िल्में",
        topSeries: "व्यक्ति पेजों पर टॉप 5 सीरीज़",
        close: "बंद करें",
    },
    it: {
        movies: "Top 5 film",
        series: "Top 5 serie",
        votes: "voti",
        failed: "Impossibile caricare, il titolo porta alla ricerca.",
        ratingsTitle: "Quali valutazioni mostrare?",
        extrasTitle: "Extra (ricarica la pagina)",
        fullReviews: "Recensioni degli utenti complete",
        topMovies: "Top 5 film nelle pagine delle persone",
        topSeries: "Top 5 serie nelle pagine delle persone",
        close: "Chiudi",
    },
    pt: {
        movies: "Top 5 filmes",
        series: "Top 5 séries",
        votes: "votos",
        failed: "Não foi possível carregar, o título leva à busca.",
        ratingsTitle: "Quais avaliações devem ser exibidas?",
        extrasTitle: "Extras (recarregue a página)",
        fullReviews: "Avaliações de usuários completas",
        topMovies: "Top 5 filmes nas páginas de pessoas",
        topSeries: "Top 5 séries nas páginas de pessoas",
        close: "Fechar",
    },
};

/** Texts in the language of the page, English as fallback */
const pageTexts = () => TEXTS[document.documentElement.lang.slice(0, 2)] ?? TEXTS.en;

// IDs of IMDb's credit category filter. Several of them in one URL mean "all of them", so a link can only use one.
const CREDIT_CATEGORIES = {
    actor: "a9ab2a8b-9153-4edb-a27a-7c2346830d77",
    actress: "7f6d81aa-23aa-4503-844d-38201eb08761",
    director: "ace5cb4c-8708-4238-9542-04641e7c8171",
};

function topSearchUrl(nameId, types, credit) {
    // e.g. "/de" or "/es-es" for the translated interface, nothing for English
    const language = window.location.pathname.match(/^\/[a-z]{2}(-[a-z]{2})?(?=\/)/)?.[0] ?? "";
    const category = CREDIT_CATEGORIES[credit];
    const filter = category ? `&credit_categories=amzn1.imdb.concept.name_credit_category.${category}` : "";
    return `https://www.imdb.com${language}/search/title/?title_type=${types}&role=${nameId}${filter}&sort=user_rating,desc`;
}

/** The credit most of the shown titles are listed for: "actor", "actress" or "director" */
function mainCredit(items) {
    const counts = {};
    for (const { creditsMetadataForName: credits } of items) {
        const credit = credits?.crews?.some((c) => c.category?.id === "director") ? "director" : credits?.cast?.category?.id;
        counts[credit] = (counts[credit] ?? 0) + 1;
    }
    return Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
}

/** Loads the search page (same origin) and reads the result list from its embedded JSON */
async function fetchTopTitles(nameId, types) {
    // a large result page, as a lot of entries can be filtered out (talk shows, voice roles, ...)
    const response = await fetch(`${topSearchUrl(nameId, types)}&count=250`);
    const html = await response.text();
    const json = new DOMParser().parseFromString(html, "text/html").getElementById("__NEXT_DATA__")?.textContent;
    const items = json && JSON.parse(json).props?.pageProps?.searchResults?.titleResults?.titleListItems;
    if (!items) throw new Error(`no result list in search page (HTTP ${response.status})`);
    return items.filter(isOwnWork).slice(0, TOP_COUNT);
}

/** Only titles the person acted in (without voice roles and archive footage) or directed */
function isOwnWork(item) {
    const { cast, crews } = item.creditsMetadataForName ?? {};
    // series do not mark voice roles, so acting in an animated title counts as one
    const animated = item.genres?.some((genre) => /animation|animación|animazione|animação|ऐनिमेशन/i.test(genre));
    const acted =
        !animated &&
        ["actor", "actress"].includes(cast?.category?.id) &&
        !cast.attributes?.some((a) => /archiv|arquivo|आर्काइव|voice|stimme|voix|voz|voce|वॉइस/i.test(a));
    return acted || !!crews?.some((c) => c.category?.id === "director");
}

const topRequests = new Map();

/** One request per person and list */
function requestTopTitles(nameId, types) {
    const key = `${nameId} ${types}`;
    if (!topRequests.has(key)) topRequests.set(key, fetchTopTitles(nameId, types));
    return topRequests.get(key);
}

function createElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
}

function createTopCard(item) {
    const card = createElement("a", "top-card");
    card.href = `https://www.imdb.com/title/${item.titleId}/`;

    const poster = createElement("img");
    // request a small version of the image instead of the original
    poster.src = item.primaryImage?.url?.replace(/\._V1_.*(?=\.\w+$)/, "._V1_QL75_UX280_") ?? "";
    poster.alt = "";

    const rating = (item.ratingSummary ?? item.ratingsSummary)?.aggregateRating;
    const votes = (item.ratingSummary ?? item.ratingsSummary)?.voteCount;
    const title = typeof item.titleText === "string" ? item.titleText : item.titleText?.text;
    const year = typeof item.releaseYear === "object" ? item.releaseYear?.year : item.releaseYear;
    const years = item.endYear && item.endYear !== year ? `${year}–${item.endYear}` : year;

    // character names for actors, job names for crew members
    const credits = item.creditsMetadataForName;
    const role = credits?.cast?.characters?.join(", ") || credits?.crews?.map((c) => c.category?.text).filter(Boolean).join(", ");

    const ratingLine = createElement("span");
    ratingLine.append(
        createElement("span", "top-card-star", "★"),
        ` ${rating ? rating.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : "–"}`,
    );

    card.append(
        poster,
        ratingLine,
        createElement("span", "top-card-title", title),
        Object.assign(createElement("span", null, role), { title: role ?? "" }),
        createElement("span", null, years),
        createElement("span", null, votes && `${votes.toLocaleString()} ${pageTexts().votes}`),
    );
    return card;
}

function findKnownForSection() {
    return document.querySelector('[data-testid="nm_flmg_kwn_for"]')?.closest("section") ?? null;
}

function addTopCss() {
    if (document.getElementById("top-lists-css")) return;
    GM_addStyle(`
        /* less space than between IMDb's own sections */
        section.top-list { padding-block: 8px; }
        section.top-list[hidden] { display: none; }
        .top-list .top-row { display: flex; gap: 16px; overflow-x: auto; padding-inline: var(--ipt-pageMargin, 24px); }
        .top-list .top-card { display: flex; flex-direction: column; gap: 2px; flex: 0 0 calc((100% - 64px) / 5); min-width: 110px; font-size: 14px; line-height: 20px; text-decoration: none; color: var(--ipt-on-base-textSecondary-color, rgba(0, 0, 0, 0.54)); }
        .top-list .top-card img { width: 100%; aspect-ratio: 2 / 3; object-fit: cover; border-radius: 0 12px 12px; margin-bottom: 4px; background: rgba(128, 128, 128, 0.2); }
        .top-list .top-card-title { font-size: 16px; font-weight: 600; color: var(--ipt-on-base-textPrimary-color, rgba(0, 0, 0, 0.87)); }
        .top-list .top-card-star { color: #f5c518; }
        /* one line each (long role lists would stretch the whole row), two for the title */
        .top-list .top-card span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; flex: none; }
        .top-list .top-card .top-card-title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; white-space: normal; min-height: 40px; }
        /* lines without text keep their height, so that nothing moves when the data arrives */
        .top-list .top-card span:not(.top-card-title) { min-height: 20px; }
        /* grey bars instead of the texts, otherwise the block looks like a large gap while loading */
        .top-list .top-card-placeholder span { color: transparent; background: linear-gradient(rgba(128, 128, 128, 0.18), rgba(128, 128, 128, 0.18)) left 4px / 60% 12px no-repeat; }
        .top-list .top-card-placeholder .top-card-title { background-size: 90% 14px; }
    `).setAttribute("id", "top-lists-css");
}

/** Empty card with the height of a real one */
function createPlaceholderCard() {
    const card = createElement("div", "top-card top-card-placeholder");
    card.append(createElement("img"), ...["", "top-card-title", "", "", ""].map((className) => createElement("span", className, "\u00a0")));
    return card;
}

/** Builds one block with the same spacing and heading as "Known for", filled as soon as the data is there */
function createTopSection(list, nameId, knownFor) {
    const section = createElement("section", `${knownFor.className} top-list`);
    section.id = list.id;
    section.dataset.nameId = nameId;

    const heading = knownFor.querySelector(".ipc-title").cloneNode(true);
    const link = heading.querySelector("a");
    link.href = topSearchUrl(nameId, list.types);
    // also drops the anchor icon and the id of the copied heading
    heading.querySelector(".ipc-title__text").textContent = topHeading(list);

    const row = createElement("div", "top-row");
    row.append(...Array.from({ length: TOP_COUNT }, createPlaceholderCard));
    section.append(heading, row);

    requestTopTitles(nameId, list.types)
        .then((items) => {
            row.replaceChildren(...items.map(createTopCard));
            link.href = topSearchUrl(nameId, list.types, mainCredit(items));
            // only hidden, a removed block would be added again by the observer
            section.hidden = items.length === 0;
        })
        .catch((err) => {
            console.warn("Top list lookup failed:", err);
            row.textContent = pageTexts().failed;
        });
    return section;
}

function addTopSections(lists) {
    const nameId = getNameId();
    // left over from the previous page
    document.querySelectorAll(".top-list").forEach((section) => section.dataset.nameId !== nameId && section.remove());
    const knownFor = findKnownForSection();
    if (!nameId || !knownFor || document.querySelector(".top-list")) return;

    addTopCss();
    // distance to the section in front, unaffected by scrolling
    const previous = knownFor.previousElementSibling;
    const distance = () => knownFor.querySelector(".ipc-title").getBoundingClientRect().top - (previous?.getBoundingClientRect().bottom ?? 0);
    const reserve = document.getElementById("top-lists-reserve");
    const reservedDistance = reserve && previous ? distance() : null;

    // the blocks take over the reserved space
    reserve?.remove();
    const sections = lists.map((list) => createTopSection(list, nameId, knownFor));
    knownFor.before(...sections);

    // the reserved height is calculated: even out what is left, so that "Known for" stays exactly where it is
    if (reservedDistance !== null) {
        const last = sections.at(-1);
        last.style.marginBottom = `${parseFloat(getComputedStyle(last).marginBottom) + reservedDistance - distance()}px`;
    }
}

const topHeading = (list) => pageTexts()[list.text];

/** Sketch of the blocks (heading bar, posters, text lines) as an image, drawn for a column of 856px */
function topSketchImage(count) {
    const bar = (x, y, width, height, radius = 2) => `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}"/>`;
    let shapes = "";
    for (let block = 0; block < count; block++) {
        const top = block * 428;
        shapes += `<rect x="24" y="${top + 8}" width="4" height="27" fill="#f5c518" fill-opacity="1"/>`;
        for (let card = 0; card < TOP_COUNT; card++) {
            const x = 24 + card * 165;
            shapes += bar(x, top + 55, 149, 224, 10) + bar(x, top + 291, 40, 12) + bar(x, top + 312, 125, 14);
            shapes += bar(x, top + 353, 90, 12) + bar(x, top + 375, 40, 12) + bar(x, top + 397, 100, 12);
        }
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 856 ${428 * count}" preserveAspectRatio="none" fill="#808080" fill-opacity="0.18">${shapes}</svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/**
 * Sketch of the blocks above "Known for" from the very beginning, so that nothing moves when they are inserted.
 * Only CSS, as adding elements before React has hydrated the page causes errors.
 */
function reserveTopSpace(lists) {
    const knownFor = 'section:has(> [data-testid="nm_flmg_kwn_for"])';
    // height of a block: poster (30% of the column width, one fifth per card) plus heading, texts and spacing
    const block = "(30cqw + 171px)";
    // the headings are real text, the first one in front of the image, the second one placed on top of it
    const [first, second] = lists.map((list) => JSON.stringify(topHeading(list)));
    const style = GM_addStyle(`
        ${knownFor} { container-type: inline-size; position: relative; }
        ${knownFor}::before {
            content: ${first};
            display: block;
            box-sizing: border-box;
            height: calc(${lists.length} * ${block});
            margin: -24px 0 24px;
            padding: 8px 0 0 36px;
            background: ${topSketchImage(lists.length)} center / 100% 100% no-repeat;
        }
        ${second ? `${knownFor}::after { content: ${second}; position: absolute; top: calc(${block} + 8px); left: 36px; }` : ""}
        ${knownFor}::before, ${knownFor}::after { font-size: 24px; font-weight: 700; line-height: 27px; }
    `);
    style.setAttribute("id", "top-lists-reserve");

    // take over the look of the "Known for" heading as soon as it exists
    const observer = new MutationObserver(() => {
        const title = findKnownForSection()?.querySelector(".ipc-title__text > span");
        if (!title) return;
        observer.disconnect();
        const { fontFamily, fontSize, fontWeight, letterSpacing, color } = getComputedStyle(title);
        style.textContent += `${knownFor}::before, ${knownFor}::after { font-family: ${fontFamily}; font-size: ${fontSize}; font-weight: ${fontWeight}; letter-spacing: ${letterSpacing}; color: ${color}; }`;
        // same distance from the left edge (measured on the text, the heading element also holds the yellow bar)
        const indent = title.getBoundingClientRect().left - findKnownForSection().getBoundingClientRect().left;
        if (indent > 0) style.textContent += `${knownFor}::before { padding-left: ${indent}px; } ${knownFor}::after { left: ${indent}px; }`;
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
}

async function initTopLists() {
    const lists = [];
    for (const list of TOP_LISTS) if (await GM_getValue(list.option, true)) lists.push(list);
    if (!lists.length) return;

    // request the data right away, only inserting it has to wait
    if (getNameId()) {
        lists.forEach((list) => requestTopTitles(getNameId(), list.types).catch(() => {}));
        reserveTopSpace(lists);
    }

    // Wait for the page to be loaded: inserting elements while React is still hydrating causes errors.
    const start = () =>
        setTimeout(() => {
            // re-add the sections whenever IMDb re-renders the page
            new MutationObserver(() => addTopSections(lists)).observe(document.documentElement, { childList: true, subtree: true });
            addTopSections(lists);
        }, 1000);
    if (document.readyState === "complete") start();
    else window.addEventListener("load", start, { once: true });
}

// -----------------------------------------------------------------------------------------------------

// Configuration Modal
function configurationMenu() {
    if (!document.getElementById("modal-css-style")) {
        GM_addStyle(`
    .modal-overlay {
        position: fixed;
        top: 0;
        left: 0;
        width: 100vw;
        height: 100vh;
        background-color: rgba(0, 0, 0, 0.6) !important;
        z-index: 9998;
        transition: background-color 0.5s ease;
    }
    
    .modal {
        font-family: var(--ipt-font-family);
        position: fixed;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
        width: 300px;
        padding: 20px;
        background-color: #fff;
        border-radius: 10px;
        box-shadow: 0px 4px 8px rgba(0, 0, 0, 0.1);
        z-index: 9999;
        opacity: 0;
        transition: opacity 0.5s ease;
    }
    
    .modal-title {
        margin-bottom: 20px;
        font-size: 16px;
        font-weight: bold;
    }
    
    .checkbox-label {
        display: block;
        margin-bottom: 10px;
    }
    
    .close-button {
        display: block;
        margin: 20px auto 0;
    }
    `).setAttribute("id", "modal-css-style");
    }

    // Darken background
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.style.backgroundColor = "rgba(0, 0, 0, 0)";
    setTimeout(() => {
        overlay.style.backgroundColor = "rgba(0, 0, 0, 0.5)";
    }, 50);

    // Create modal
    const modal = document.createElement("div");
    modal.className = "modal";
    setTimeout(() => {
        modal.style.opacity = "1";
    }, 50);

    // Title of the modal
    const title = document.createElement("h3");
    title.innerText = pageTexts().ratingsTitle;
    title.className = "modal-title";
    modal.appendChild(title);

    // Add checkboxes
    RATING_SOURCE_OPTIONS.forEach((ratingSource) => {
        const sourceKey = ratingSource.replace(/\s/g, "");
        const label = document.createElement("label");
        label.className = "checkbox-label";

        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = GM_getValue(sourceKey, true);

        checkbox.addEventListener("change", () => {
            GM_setValue(sourceKey, checkbox.checked);
            if (!checkbox.checked) {
                document.querySelector(`span.rating-bar__base-button[${sourceKey}]`)?.remove();
            } else {
                // trigger observer to add new badges
                const tempElement = document.createElement("div");
                document.body.appendChild(tempElement);
                document.body.removeChild(tempElement);
            }
        });

        label.appendChild(checkbox);
        label.appendChild(document.createTextNode(` ${ratingSource}`));
        modal.appendChild(label);
    });

    const extrasTitle = document.createElement("h3");
    extrasTitle.innerText = pageTexts().extrasTitle;
    extrasTitle.className = "modal-title";
    extrasTitle.style.marginTop = "20px";
    modal.appendChild(extrasTitle);

    EXTRA_OPTIONS.forEach((key) => {
        const label = document.createElement("label");
        label.className = "checkbox-label";

        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = GM_getValue(key, true);
        checkbox.addEventListener("change", () => GM_setValue(key, checkbox.checked));

        label.appendChild(checkbox);
        label.appendChild(document.createTextNode(` ${pageTexts()[key]}`));
        modal.appendChild(label);
    });

    // Add button to close
    const closeButton = document.createElement("button");
    closeButton.innerText = pageTexts().close;
    closeButton.className =
        "close-button ipc-btn ipc-btn--half-padding ipc-btn--default-height ipc-btn--core-accent1 ipc-btn--theme-baseAlt ";

    const closeModal = () => {
        document.body.removeChild(overlay);
        document.body.removeChild(modal);
    };

    closeButton.addEventListener("click", closeModal);
    modal.appendChild(closeButton);

    // Add modal and overlay to the DOM
    document.body.appendChild(overlay);
    document.body.appendChild(modal);

    // Close modal on click outside
    overlay.addEventListener("click", closeModal);
}

function isVideoGame(element) {
    const text = element.textContent;
    return (
        text.toLowerCase().includes("game") ||
        text.includes("Jeu vidéo") ||
        text.includes("Videospiel") ||
        text.includes("Videogioco") ||
        text.includes("Videojuego") ||
        text.includes("वीडियो गेम")
    );
}

// add and keep elements in header container
async function main() {
    // also started on title pages, as a person page can be opened from there without a reload
    initTopLists();
    if (!imdbId) return;
    if (await GM_getValue("fullReviews", true)) adjustReviewCards();

    // ignore episode view
    if (!document.title.includes('"')) {
        addCss();

        const observer = new MutationObserver(async () => {
            // ignore video games
            const metadataFirstElement = document
                .querySelector('[data-testid="hero__pageTitle"]')
                ?.parentElement?.querySelector("ul > li");
            if (metadataFirstElement && !isVideoGame(metadataFirstElement)) {
                // make sure CSS is not removed from DOM
                addCss();
                await Promise.all([
                    addMyAnimeListRatingBadge(),
                    addRottenTomatoesRatingBadge(),
                    addMetacriticRatingBadge(),
                    addDoubanRatingBadge(),
                    addTmdbRatingBadge(),
                ]).catch((e) => console.error("Badge loading error:", e));

                collectMetadataForClipboard();
            }
        });

        observer.observe(document.documentElement, { childList: true, subtree: true });
    }
}

// -----------------------------------------------------------------------------------------------------
// Main
// -----------------------------------------------------------------------------------------------------

main();
// GM_setValue("authorsMode", true);
