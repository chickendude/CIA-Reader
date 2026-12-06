package com.ciareader.reader.ui.reader

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import com.ciareader.reader.data.dictionary.LemmaTranslations
import com.ciareader.reader.data.dictionary.WordTranslation
import com.ciareader.reader.data.reader.KnownStatus
import com.ciareader.reader.data.reader.ParseCandidate
import com.ciareader.reader.data.reader.ReaderToken
import com.ciareader.reader.data.reader.SentenceTranslation
import com.ciareader.reader.ui.theme.CiaReaderTheme
import androidx.compose.ui.text.TextRange
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class)
class ReaderScreenTest {

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun rendersChapterTextAndTitle() {
        compose.setContent {
            CiaReaderTheme {
                ReaderScreenContent(
                    state = ReaderUiState(
                        isLoading = false,
                        title = "My Book",
                        tokens = listOf(
                            token("Hello", isWord = true),
                            token(" ", isWord = false),
                            token("world", isWord = true, status = KnownStatus.KNOWN),
                        ),
                    ),
                    onBack = {},
                    onWordTap = {},
                    onDismissWord = {},
                    onPrevChapter = {},
                    onNextChapter = {},
                    onRetry = {},
                    onToggleStatus = {},
                    onRecordPosition = { _, _ -> },
                    onRestoreConsumed = {},
                    onToggleRomanize = {},
                    onTogglePageMode = {},
                )
            }
        }
        compose.onNodeWithText("My Book").assertIsDisplayed()
        compose.onNodeWithText("Hello world").assertIsDisplayed()
    }

    @Test
    fun rendersRomanizationWhenEnabled() {
        compose.setContent {
            CiaReaderTheme {
                ReaderScreenContent(
                    state = ReaderUiState(
                        isLoading = false,
                        title = "Book",
                        romanize = true,
                        tokens = listOf(
                            ReaderToken(0, "नमस्ते", true, KnownStatus.UNKNOWN, "l1", "namaste", null, false, false, true),
                        ),
                    ),
                    onBack = {},
                    onWordTap = {},
                    onDismissWord = {},
                    onPrevChapter = {},
                    onNextChapter = {},
                    onRetry = {},
                    onToggleStatus = {},
                    onRecordPosition = { _, _ -> },
                    onRestoreConsumed = {},
                    onToggleRomanize = {},
                    onTogglePageMode = {},
                )
            }
        }
        compose.onNodeWithText("namaste").assertIsDisplayed()
    }

    @Test
    fun chapterChevronNavigatesNext() {
        var next = false
        compose.setContent {
            CiaReaderTheme {
                ReaderScreenContent(
                    state = ReaderUiState(isLoading = false, title = "Book", chapterCount = 2, chapterIdx = 0),
                    onBack = {},
                    onWordTap = {},
                    onDismissWord = {},
                    onPrevChapter = {},
                    onNextChapter = { next = true },
                    onRetry = {},
                    onToggleStatus = {},
                    onRecordPosition = { _, _ -> },
                    onRestoreConsumed = {},
                    onToggleRomanize = {},
                    onTogglePageMode = {},
                )
            }
        }
        compose.onNodeWithContentDescription("Next chapter").performClick()
        assertTrue(next)
    }

    @Test
    fun chapterListSelectsAChapter() {
        var picked: String? = null
        compose.setContent {
            CiaReaderTheme {
                ChapterListSheet(
                    chapters = listOf(
                        ReaderChapterRef("Intro", textId = "t0", chapterIdx = null, isCurrent = false, wordCount = 1200),
                        ReaderChapterRef("Two", textId = "t1", chapterIdx = null, isCurrent = true),
                    ),
                    onSelect = { picked = it.textId },
                )
            }
        }
        // Chapters are numbered so duplicate/blank titles stay distinguishable.
        compose.onNodeWithText("1. Intro").assertIsDisplayed()
        compose.onNodeWithText("2. Two").assertIsDisplayed()
        compose.onNodeWithText("1200 words").assertIsDisplayed()
        compose.onNodeWithText("Current").assertIsDisplayed()
        compose.onNodeWithText("1. Intro").performClick()
        assertEquals("t0", picked)
    }

    @Test
    fun showsSettingsButton() {
        compose.setContent {
            CiaReaderTheme {
                ReaderScreenContent(
                    state = ReaderUiState(isLoading = false, title = "Book"),
                    onBack = {},
                    onWordTap = {},
                    onDismissWord = {},
                    onPrevChapter = {},
                    onNextChapter = {},
                    onRetry = {},
                    onToggleStatus = {},
                    onRecordPosition = { _, _ -> },
                    onRestoreConsumed = {},
                    onToggleRomanize = {},
                    onTogglePageMode = {},
                )
            }
        }
        compose.onNodeWithContentDescription("Reader settings").assertIsDisplayed()
    }

    @Test
    fun settingsSheetStepsFontAndToggles() {
        var font: Int? = null
        var pagedToggled = false
        compose.setContent {
            CiaReaderTheme {
                ReaderSettingsSheet(
                    fontSize = 18,
                    lineSpacing = 1.5f,
                    pageMode = false,
                    romanize = false,
                    onSetFontSize = { font = it },
                    onSetLineSpacing = {},
                    onTogglePageMode = { pagedToggled = true },
                    onToggleRomanize = {},
                )
            }
        }
        compose.onNodeWithText("18pt").assertIsDisplayed()
        compose.onNodeWithContentDescription("Increase font size").performClick()
        assertEquals(19, font)
        compose.onNodeWithText("Page mode").performClick()
        assertTrue(pagedToggled)
    }

    @Test
    fun showsErrorAndRetry() {
        var retried = false
        compose.setContent {
            CiaReaderTheme {
                ReaderScreenContent(
                    state = ReaderUiState(isLoading = false, errorMessage = "Not found."),
                    onBack = {},
                    onWordTap = {},
                    onDismissWord = {},
                    onPrevChapter = {},
                    onNextChapter = {},
                    onRetry = { retried = true },
                    onToggleStatus = {},
                    onRecordPosition = { _, _ -> },
                    onRestoreConsumed = {},
                    onToggleRomanize = {},
                    onTogglePageMode = {},
                )
            }
        }
        compose.onNodeWithText("Not found.").assertIsDisplayed()
        compose.onNodeWithText("Retry").performClick()
        assertTrue(retried)
    }

    @Test
    fun wordDetailsShowsTranslations() {
        compose.setContent {
            CiaReaderTheme {
                WordDetails(
                    token = ReaderToken(
                        idx = 0,
                        surface = "नमस्ते",
                        isWord = true,
                        status = KnownStatus.LEARNING,
                        lemmaId = "l1",
                        romanization = "namaste",
                        glossDefault = "hello",
                        isOov = false,
                        isAmbiguous = false,
                        hasDefinition = true,
                    ),
                    translations = LemmaTranslations(
                        headword = "नमस्ते",
                        pos = "INTJ",
                        gloss = "hello",
                        personal = emptyList(),
                        official = listOf(WordTranslation("greeting", "Platts")),
                        community = emptyList(),
                    ),
                    isLoading = false,
                )
            }
        }
        // The headword/status/translate live in the popup header now; the body
        // shows the dictionary translations.
        compose.onNodeWithText("1. greeting").assertIsDisplayed()
        // Attribution is intentionally not surfaced in the reader (web parity).
        compose.onNodeWithText("Platts").assertDoesNotExist()
    }

    @Test
    fun wordPopupHeaderShowsFrequencyAndLoanLabel() {
        compose.setContent {
            CiaReaderTheme {
                WordPopupHeader(
                    headword = "कोट",
                    englishLoan = true,
                    pos = "NOUN",
                    romanization = null,
                    frequency = 7,
                    showRadial = true,
                    status = KnownStatus.UNKNOWN,
                    onKnown = {},
                    onRefresh = {},
                    onLearn = {},
                    onIgnore = {},
                    onTranslate = {},
                    expanded = false,
                    onToggleExpand = {},
                    onClose = {},
                )
            }
        }
        compose.onNodeWithText("7×").assertIsDisplayed()
        compose.onNodeWithContentDescription("English loan").performClick()
        assertEquals("English loan", org.robolectric.shadows.ShadowToast.getTextOfLatestToast())
    }

    @Test
    fun wordPopupHeaderHidesFrequencyBadgeWhenAbsent() {
        compose.setContent {
            CiaReaderTheme {
                WordPopupHeader(
                    headword = "aldatu",
                    pos = "VERB",
                    romanization = null,
                    frequency = null,
                    showRadial = true,
                    status = KnownStatus.UNKNOWN,
                    onKnown = {},
                    onRefresh = {},
                    onLearn = {},
                    onIgnore = {},
                    onTranslate = {},
                    expanded = false,
                    onToggleExpand = {},
                    onClose = {},
                )
            }
        }
        compose.onNodeWithText("7×").assertDoesNotExist()
    }

    @Test
    fun wordDetailsShowsParseSwitcherAndSwitchesParse() {
        var picked: String? = null
        compose.setContent {
            CiaReaderTheme {
                WordDetails(
                    token = ReaderToken(
                        idx = 0,
                        surface = "सोने",
                        isWord = true,
                        status = KnownStatus.UNKNOWN,
                        lemmaId = "l-gold",
                        romanization = null,
                        glossDefault = null,
                        isOov = false,
                        isAmbiguous = true,
                        hasDefinition = true,
                        candidates = listOf(ParseCandidate("l-sleep", "सोना", "VERB", "to sleep")),
                    ),
                    translations = LemmaTranslations(
                        headword = "सोना",
                        pos = "NOUN",
                        gloss = "gold",
                        personal = emptyList(),
                        official = listOf(WordTranslation("gold", null)),
                        community = emptyList(),
                    ),
                    isLoading = false,
                    activeParseLemmaId = "l-gold",
                    primaryHeadword = "सोना",
                    primaryPos = "NOUN",
                    onSelectParse = { picked = it },
                )
            }
        }
        // Both parses appear as chips (POS disambiguates the shared headword).
        compose.onNodeWithText("सोना · NOUN").assertIsDisplayed()
        compose.onNodeWithText("सोना · VERB").assertIsDisplayed()
        compose.onNodeWithText("सोना · VERB").performClick()
        assertEquals("l-sleep", picked)
    }

    @Test
    fun wordDetailsHidesParseSwitcherWhenUnambiguous() {
        compose.setContent {
            CiaReaderTheme {
                WordDetails(
                    token = ReaderToken(0, "नमस्ते", true, KnownStatus.UNKNOWN, "l1", "namaste", "hello", false, false, true),
                    translations = null,
                    isLoading = false,
                    activeParseLemmaId = "l1",
                    primaryHeadword = "नमस्ते",
                    primaryPos = "INTJ",
                )
            }
        }
        // A single parse: no switcher chip pair, just the headword title.
        compose.onNodeWithText("नमस्ते · INTJ").assertDoesNotExist()
    }

    @Test
    fun wordDetailsFallsBackToInlineGloss() {
        compose.setContent {
            CiaReaderTheme {
                WordDetails(
                    token = ReaderToken(0, "नमस्ते", true, KnownStatus.UNKNOWN, "l1", "namaste", "hello", false, false, true),
                    translations = null,
                    isLoading = false,
                )
            }
        }
        compose.onNodeWithText("1. hello").assertIsDisplayed()
    }

    /**
     * Saving the spot, at the UI layer: rendering the reader in page mode must
     * report the current reading position (the top token of the visible page)
     * so it can be persisted. This is the wiring that was missing — page mode
     * never called onRecordPosition, so reopening a book never resumed.
     */
    @Test
    fun pageModeSavesReadingPosition() {
        var recordedToken: Int? = null
        compose.setContent {
            CiaReaderTheme {
                ReaderScreenContent(
                    state = ReaderUiState(
                        isLoading = false,
                        title = "Book",
                        pageMode = true,
                        tokens = listOf(
                            token("alpha", isWord = true),
                            token(" ", isWord = false),
                            token("beta", isWord = true),
                        ),
                    ),
                    onBack = {},
                    onWordTap = {},
                    onDismissWord = {},
                    onPrevChapter = {},
                    onNextChapter = {},
                    onRetry = {},
                    onToggleStatus = {},
                    onRecordPosition = { tokenIdx, _ -> recordedToken = tokenIdx },
                    onRestoreConsumed = {},
                    onToggleRomanize = {},
                    onTogglePageMode = {},
                )
            }
        }
        compose.waitForIdle()
        // The first page starts at the first token, so that's the saved spot.
        assertEquals(0, recordedToken)
    }

    @Test
    fun wordDetailsShowsSentenceTranslationResultWhenAutoExpanded() {
        compose.setContent {
            CiaReaderTheme {
                WordDetails(
                    token = ReaderToken(0, "नमस्ते", true, KnownStatus.UNKNOWN, "l1", null, null, false, false, true),
                    translations = null,
                    isLoading = false,
                    sentenceTranslation = SentenceTranslation("नमस्ते दुनिया।", "Hello world."),
                    autoExpandSentence = true, // expanded right after an explicit translate
                )
            }
        }
        compose.onNodeWithText("Hello world.").assertIsDisplayed()
        compose.onNodeWithText("नमस्ते दुनिया।").assertIsDisplayed()
    }

    @Test
    fun wordDetailsSentenceTranslationStartsCollapsedAndExpandsOnTap() {
        compose.setContent {
            CiaReaderTheme {
                WordDetails(
                    token = ReaderToken(0, "नमस्ते", true, KnownStatus.UNKNOWN, "l1", null, null, false, false, true),
                    translations = null,
                    isLoading = false,
                    sentenceTranslation = SentenceTranslation("नमस्ते दुनिया।", "Hello world."),
                    // autoExpandSentence defaults false → collapsed (recall behaviour)
                )
            }
        }
        compose.onNodeWithText("Sentence translation", substring = true).assertIsDisplayed()
        compose.onNodeWithText("Hello world.").assertDoesNotExist()
        compose.onNodeWithText("Sentence translation", substring = true).performClick()
        compose.onNodeWithText("Hello world.").assertIsDisplayed()
    }

    @Test
    fun editingDefinitionSavesAndClearingDeletesIt() {
        var edited: Pair<String, String>? = null
        var deleted: String? = null
        compose.setContent {
            CiaReaderTheme {
                WordDetails(
                    token = ReaderToken(0, "aldatu", true, KnownStatus.UNKNOWN, "l1", null, null, false, false, true),
                    translations = LemmaTranslations(
                        headword = "aldatu",
                        pos = "VERB",
                        gloss = null,
                        personal = listOf(WordTranslation("my note", null, "p1")),
                        official = emptyList(),
                        community = emptyList(),
                    ),
                    isLoading = false,
                    onEditDefinition = { id, text, _ -> edited = id to text },
                    onDeleteDefinition = { deleted = it },
                )
            }
        }
        // Each line becomes a separate meaning when saved.
        compose.onNodeWithText("1. my note").performClick()
        compose.onNode(hasSetTextAction()).performTextClearance()
        compose.onNode(hasSetTextAction()).performTextInput("changed, revised\na second meaning")
        compose.onNodeWithContentDescription("Save definition").performClick()
        assertEquals("p1" to "changed, revised; a second meaning", edited)

        // Saving the empty field deletes the note.
        compose.onNodeWithText("1. my note").performClick()
        compose.onNode(hasSetTextAction()).performTextClearance()
        compose.onNodeWithContentDescription("Save definition").performClick()
        assertEquals("p1", deleted)
    }

    @Test
    fun togglingPrivateSavesTheNoteAsPrivate() {
        var addedPrivate: Boolean? = null
        compose.setContent {
            CiaReaderTheme {
                WordDetails(
                    token = ReaderToken(0, "etxe", true, KnownStatus.UNKNOWN, "l1", null, null, false, false, true),
                    translations = LemmaTranslations(
                        headword = "etxe",
                        pos = "NOUN",
                        gloss = null,
                        personal = emptyList(),
                        official = emptyList(),
                        community = emptyList(),
                    ),
                    isLoading = false,
                    onAddDefinition = { _, isPrivate -> addedPrivate = isPrivate },
                )
            }
        }
        compose.onNodeWithText("Add your own definition").performClick()
        compose.onNode(hasSetTextAction()).performTextInput("my private note")
        compose.onNodeWithText("Private (only you)").performClick()
        compose.onNodeWithContentDescription("Save definition").performClick()
        assertEquals(true, addedPrivate)
    }

    @Test
    fun adminCanHideACommunityTranslation() {
        var hidden: Pair<String, Boolean>? = null
        compose.setContent {
            CiaReaderTheme {
                WordDetails(
                    token = ReaderToken(0, "etxe", true, KnownStatus.UNKNOWN, "l1", null, null, false, false, true),
                    translations = LemmaTranslations(
                        headword = "etxe",
                        pos = "NOUN",
                        gloss = null,
                        personal = emptyList(),
                        official = emptyList(),
                        community = listOf(WordTranslation("bad gloss", null, "c1")),
                    ),
                    isLoading = false,
                    isAdmin = true,
                    onHideTranslation = { id, h -> hidden = id to h },
                )
            }
        }
        compose.onNodeWithContentDescription("Hide translation from readers").performClick()
        assertEquals("c1" to true, hidden)
    }

    @Test
    fun nonAdminSeesNoHideButton() {
        compose.setContent {
            CiaReaderTheme {
                WordDetails(
                    token = ReaderToken(0, "etxe", true, KnownStatus.UNKNOWN, "l1", null, null, false, false, true),
                    translations = LemmaTranslations(
                        headword = "etxe",
                        pos = "NOUN",
                        gloss = null,
                        personal = emptyList(),
                        official = emptyList(),
                        community = listOf(WordTranslation("bad gloss", null, "c1")),
                    ),
                    isLoading = false,
                    isAdmin = false,
                )
            }
        }
        compose.onNodeWithText("1. bad gloss").assertIsDisplayed()
        compose.onNodeWithContentDescription("Hide translation from readers").assertDoesNotExist()
    }

    @Test
    fun adminUnhidesAHiddenRowFromTheReveal() {
        var hidden: Pair<String, Boolean>? = null
        compose.setContent {
            CiaReaderTheme {
                WordDetails(
                    token = ReaderToken(0, "etxe", true, KnownStatus.UNKNOWN, "l1", null, null, false, false, true),
                    translations = LemmaTranslations(
                        headword = "etxe",
                        pos = "NOUN",
                        gloss = null,
                        personal = emptyList(),
                        official = emptyList(),
                        community = listOf(WordTranslation("bad gloss", null, "c1", hidden = true)),
                    ),
                    isLoading = false,
                    isAdmin = true,
                    onHideTranslation = { id, h -> hidden = id to h },
                )
            }
        }
        // Hidden row stays out of the list until the reveal is expanded.
        compose.onNodeWithText("1. bad gloss").assertDoesNotExist()
        compose.onNodeWithText("Show 1 hidden").performClick()
        compose.onNodeWithText("1. bad gloss").assertIsDisplayed()
        compose.onNodeWithContentDescription("Show translation to readers").performClick()
        assertEquals("c1" to false, hidden)
    }

    @Test
    fun tappingDictionaryDefinitionSavesItAsYourOwn() {
        var saved: Pair<String?, String>? = null
        compose.setContent {
            CiaReaderTheme {
                WordDetails(
                    token = ReaderToken(0, "etxe", true, KnownStatus.UNKNOWN, "l1", null, null, false, false, true),
                    translations = LemmaTranslations(
                        headword = "etxe",
                        pos = "NOUN",
                        gloss = null,
                        personal = emptyList(),
                        official = listOf(WordTranslation("house", "Elhuyar", "o1")),
                        community = emptyList(),
                    ),
                    isLoading = false,
                    onSaveDictionaryDefinition = { parent, text, _ -> saved = parent to text },
                )
            }
        }
        // A personal copy keeps the original dictionary entry as its parent.
        compose.onNodeWithText("1. house").performClick()
        compose.onNode(hasSetTextAction()).performTextClearance()
        compose.onNode(hasSetTextAction()).performTextInput("house (home)")
        compose.onNodeWithContentDescription("Save definition").performClick()
        assertEquals("o1" to "house (home)", saved)
    }

    @Test
    fun tappingAddPlaceholderOpensInlineEditor() {
        var editing = false
        compose.setContent {
            CiaReaderTheme {
                WordDetails(
                    token = ReaderToken(0, "aldatu", true, KnownStatus.UNKNOWN, "l1", null, null, false, false, true),
                    translations = null,
                    isLoading = false,
                    onEditingChange = { editing = it },
                )
            }
        }
        compose.onNodeWithText("Add your own definition").performClick()
        assertTrue(editing)
    }

    @Test
    fun wordPopupHeaderShowsWordAndExpandToggles() {
        var expandTapped = false
        var closed = false
        compose.setContent {
            CiaReaderTheme {
                WordPopupHeader(
                    headword = "aldatu",
                    pos = "VERB",
                    romanization = null,
                    showRadial = true,
                    status = KnownStatus.UNKNOWN,
                    onKnown = {},
                    onRefresh = {},
                    onLearn = {},
                    onIgnore = {},
                    onTranslate = {},
                    expanded = false,
                    onToggleExpand = { expandTapped = true },
                    onClose = { closed = true },
                )
            }
        }
        // The word + POS live on the top row; expand sits left of the close X.
        compose.onNodeWithText("aldatu").assertIsDisplayed()
        compose.onNodeWithText("VERB").assertIsDisplayed()
        compose.onNodeWithContentDescription("Expand").performClick()
        assertTrue(expandTapped)
        compose.onNodeWithContentDescription("Close word").performClick()
        assertTrue(closed)
    }

    @Test
    fun radialButtonTapMarksKnown() {
        var tapped = false
        compose.setContent {
            CiaReaderTheme {
                RadialActionButton(
                    status = KnownStatus.UNKNOWN,
                    onKnown = { tapped = true },
                    onRefresh = {},
                    onLearn = {},
                    onIgnore = {},
                    onTranslate = {},
                )
            }
        }
        // A quick tap on the centre checkmark marks the word known.
        compose.onNodeWithContentDescription("Known").performTouchInput { click() }
        assertTrue(tapped)
    }

    @Test
    fun radialSelectionMapsDirectionsToActions() {
        val dz = 20f
        // Centre / dead zone → null (means "known").
        assertEquals(null, radialSelectionFor(Offset(0f, 0f), dz))
        assertEquals(null, radialSelectionFor(Offset(5f, 5f), dz))
        // Screen y is down: right=translate, down=ignore, left=learn, up=refresh.
        assertEquals(RadialAction.TRANSLATE, radialSelectionFor(Offset(100f, 0f), dz))
        assertEquals(RadialAction.IGNORE, radialSelectionFor(Offset(0f, 100f), dz))
        assertEquals(RadialAction.LEARN, radialSelectionFor(Offset(-100f, 0f), dz))
        assertEquals(RadialAction.REFRESH, radialSelectionFor(Offset(0f, -100f), dz))
    }

    @Test
    fun wordDetailsShowsReferenceSearchWhenAvailableEvenWithNoEntries() {
        compose.setContent {
            CiaReaderTheme {
                WordDetails(
                    token = ReaderToken(0, "etxea", true, KnownStatus.UNKNOWN, "l1", null, null, false, false, true),
                    translations = null,
                    isLoading = false,
                    basqueReference = emptyList(),
                    basqueRefAvailable = true,
                )
            }
        }
        // The panel and its search box appear so the user can recover the lemma.
        // (Below the word sheet's fold, hence assertExists rather than isDisplayed.)
        compose.onNodeWithText("Reference dictionaries").assertExists()
        compose.onNodeWithText("Search…").assertExists()
        compose.onNodeWithText("No ES entries.").assertExists()
        // The "admin" tag was removed.
        compose.onNodeWithText("admin").assertDoesNotExist()
    }

    @Test
    fun referenceSearchResetXAppearsWhenChangedAndResetsAndCloses() {
        var searchText by mutableStateOf("abiatu")
        var resetTo: String? = null
        var closed = false
        compose.setContent {
            CiaReaderTheme {
                WordDetails(
                    token = ReaderToken(0, "abiatu", true, KnownStatus.UNKNOWN, "l1", null, null, false, false, true),
                    translations = null,
                    isLoading = false,
                    basqueReference = emptyList(),
                    basqueRefAvailable = true,
                    basqueRefSearch = searchText,
                    basqueRefPrefill = "abiatu",
                    onBasqueRefSearchInput = { resetTo = it },
                    onEditingChange = { if (!it) closed = true },
                )
            }
        }
        // Open the field — prefilled with "abiatu", so no reset X yet.
        compose.onNodeWithContentDescription("Search reference dictionaries").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Reset search").assertDoesNotExist()

        // Change the text away from the prefilled word → the X appears.
        searchText = "abia"
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Reset search").assertExists()

        // Tapping it resets the text to the original word and closes the field.
        resetTo = null
        compose.onNodeWithContentDescription("Reset search").performClick()
        assertEquals("abiatu", resetTo)
        assertTrue(closed)
    }

    @Test
    fun openingReferenceSearchPutsCursorAtEnd() {
        compose.setContent {
            CiaReaderTheme {
                WordDetails(
                    token = ReaderToken(0, "etxea", true, KnownStatus.UNKNOWN, "l1", null, null, false, false, true),
                    translations = null,
                    isLoading = false,
                    basqueReference = emptyList(),
                    basqueRefAvailable = true,
                    basqueRefSearch = "etxea",
                    basqueRefPrefill = "etxea",
                )
            }
        }
        compose.onNodeWithContentDescription("Search reference dictionaries").performClick()
        compose.waitForIdle()
        // The field opens with the cursor collapsed at the end of the prefilled word
        // (so trimming the tail is one tap away), not at position 0.
        val selection = compose
            .onNode(hasSetTextAction())
            .fetchSemanticsNode()
            .config[SemanticsProperties.TextSelectionRange]
        assertEquals(TextRange("etxea".length), selection)
    }

    @Test
    fun wordDetailsReferenceSuggestionTapFiresSearch() {
        var searched: String? = null
        compose.setContent {
            CiaReaderTheme {
                WordDetails(
                    token = ReaderToken(0, "etxea", true, KnownStatus.UNKNOWN, "l1", null, null, false, false, true),
                    translations = null,
                    isLoading = false,
                    basqueReference = emptyList(),
                    basqueRefAvailable = true,
                    basqueRefSearch = "etx",
                    basqueRefSuggestions = listOf("etxe", "etxalde"),
                    onBasqueRefSearch = { searched = it },
                )
            }
        }
        // Suggestions live in the floating overlay, shown only while editing — open it first.
        compose.onNodeWithContentDescription("Search reference dictionaries").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("etxe").performClick()
        assertEquals("etxe", searched)
    }

    @Test
    fun tappingReferenceSearchBoxRequestsFocusablePopup() {
        var editing: Boolean? = null
        compose.setContent {
            CiaReaderTheme {
                WordDetails(
                    token = ReaderToken(0, "etxea", true, KnownStatus.UNKNOWN, "l1", null, null, false, false, true),
                    translations = null,
                    isLoading = false,
                    basqueReference = emptyList(),
                    basqueRefAvailable = true,
                    basqueRefSearch = "etxea",
                    onEditingChange = { editing = it },
                )
            }
        }
        // Tapping the box must ask the host to make the popup focusable — otherwise a
        // field inside a non-focusable popup can't take the cursor or raise the keyboard.
        compose.onNodeWithContentDescription("Search reference dictionaries").performClick()
        assertEquals(true, editing)
    }

    @Test
    fun showsDividerBetweenPersonalNoteAndDictionaryDefs() {
        compose.setContent {
            CiaReaderTheme {
                WordDetails(
                    token = ReaderToken(0, "etxe", true, KnownStatus.UNKNOWN, "l1", null, null, false, false, true),
                    translations = LemmaTranslations(
                        headword = "etxe",
                        pos = "iz.",
                        gloss = null,
                        personal = listOf(WordTranslation("my note", null, "p1")),
                        official = listOf(WordTranslation("house", null)),
                        community = emptyList(),
                    ),
                    isLoading = false,
                )
            }
        }
        compose.onNodeWithTag("personalNoteDivider").assertExists()
    }

    @Test
    fun noDividerWhenThereIsNoPersonalNote() {
        compose.setContent {
            CiaReaderTheme {
                WordDetails(
                    token = ReaderToken(0, "etxe", true, KnownStatus.UNKNOWN, "l1", null, null, false, false, true),
                    translations = LemmaTranslations(
                        headword = "etxe",
                        pos = "iz.",
                        gloss = null,
                        personal = emptyList(),
                        official = listOf(WordTranslation("house", null)),
                        community = emptyList(),
                    ),
                    isLoading = false,
                )
            }
        }
        compose.onNodeWithTag("personalNoteDivider").assertDoesNotExist()
    }

    private fun token(surface: String, isWord: Boolean, status: KnownStatus = KnownStatus.UNKNOWN) =
        ReaderToken(0, surface, isWord, status, null, null, null, false, false, false)
}
