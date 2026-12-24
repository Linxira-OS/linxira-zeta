// SPDX-License-Identifier: Apache-2.0

package i18n

import "testing"

func TestNormalizeAndResolveFallback(t *testing.T) {
	cases := []struct {
		tag, normalized, resolved string
	}{
		{"en", LocaleEnglish, LocaleEnglish},
		{"en-US", LocaleEnglish, LocaleEnglish},
		{"zh-CN", LocaleChinese, LocaleChinese},
		{"zh_Hans_CN", LocaleChinese, LocaleChinese},
		{"ZH", LocaleChinese, LocaleChinese},
		{"fr", "", LocaleEnglish},
		{"", "", LocaleEnglish},
		{"  ", "", LocaleEnglish},
	}
	for _, tc := range cases {
		if got := Normalize(tc.tag); got != tc.normalized {
			t.Errorf("Normalize(%q) = %q, want %q", tc.tag, got, tc.normalized)
		}
		if got := Resolve(tc.tag); got != tc.resolved {
			t.Errorf("Resolve(%q) = %q, want %q", tc.tag, got, tc.resolved)
		}
	}
	if !IsSupported("zh-CN") || !IsSupported("en") || IsSupported("fr") {
		t.Fatal("IsSupported mismatch")
	}
}

func TestCatalogParity(t *testing.T) {
	en := catalog[LocaleEnglish]
	zh := catalog[LocaleChinese]
	if len(en) == 0 || len(zh) == 0 {
		t.Fatal("catalog is empty")
	}
	for key, text := range en {
		if text == "" {
			t.Errorf("English key %q is empty", key)
		}
		if got := zh[key]; got == "" {
			t.Errorf("Chinese catalog missing key %q", key)
		}
	}
	for key, text := range zh {
		if text == "" {
			t.Errorf("Chinese key %q is empty", key)
		}
		if _, ok := en[key]; !ok {
			t.Errorf("Chinese catalog has key %q missing from English", key)
		}
	}
}

func TestTranslateFallbackAndFormat(t *testing.T) {
	if got := T(LocaleChinese, AppName); got != "Zeta 终端" {
		t.Fatalf("zh app name = %q", got)
	}
	if got := T("fr-FR", AppName); got != "Zeta Terminal" {
		t.Fatal("unknown locale must fall back to English")
	}
	if got := T(LocaleEnglish, Key("missing.key")); got != "missing.key" {
		t.Fatalf("unknown key = %q", got)
	}
	if got := Tf(LocaleChinese, AboutVersionFormat, "1.2.3"); got != "版本 1.2.3" {
		t.Fatalf("formatted version = %q", got)
	}
}

func TestAgentLanguage(t *testing.T) {
	if got := AgentLanguage("en"); got != "en" {
		t.Fatalf("en agent language = %q", got)
	}
	if got := AgentLanguage("zh-CN"); got != "zh" {
		t.Fatalf("zh agent language = %q", got)
	}
	if got := AgentLanguage("fr"); got != "" {
		t.Fatalf("unknown agent language = %q", got)
	}
}

func TestAgentConfigKeysCoverBothLocales(t *testing.T) {
	keys := []Key{
		SettingsAgentFilesDescription,
		SettingsAgentFilesSave,
		SettingsAgentFilesSaved,
		SettingsAgentFilesSaveFailed,
		SettingsAgentFilesUnavailable,
		SettingsAgentFilesMissing,
		SettingsAgentModelsLabel,
		SettingsAgentModelsPlaceholder,
		SettingsAgentEnvEmpty,
		SettingsAgentEnvValueSet,
		SettingsAgentEnvValueLabel,
		SettingsAgentEnvValueLabelNamed,
		SettingsAgentEnvValuePlaceholder,
		SettingsAgentEnvReplace,
		SettingsAgentEnvCancel,
		SettingsAgentEnvAdd,
		SettingsAgentEnvNewKey,
		SettingsAgentEnvInvalidKey,
		SettingsAgentEnvInvalidKeyNamed,
		SettingsAgentEnvHint,
		SettingsNavZetaModels,
		SettingsZetaSectionDesc,
		SettingsUnsaved,
	}
	for _, locale := range []string{LocaleEnglish, LocaleChinese} {
		for _, key := range keys {
			if text := T(locale, key); text == "" || text == string(key) {
				t.Errorf("%s is missing in %s", key, locale)
			}
		}
	}
	if en, zh := T(LocaleEnglish, SettingsAgentFilesSave), T(LocaleChinese, SettingsAgentFilesSave); en == zh {
		t.Errorf("agent file save label is not translated: %q", en)
	}
}
