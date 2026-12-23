// SPDX-License-Identifier: Apache-2.0

package guide

import (
	"strings"
	"testing"
)

func TestGuidesStayBilingualAndShort(t *testing.T) {
	en, zh := English(), Chinese()
	for name, body := range map[string]string{"en": en, "zh-CN": zh} {
		if strings.TrimSpace(body) == "" {
			t.Fatalf("%s guide is empty", name)
		}
		if len(strings.Split(body, "\n")) > 120 {
			t.Fatalf("%s guide is too long for a quickstart", name)
		}
	}
	for _, heading := range []string{"## Supported platforms", "## First launch", "## Keyboard shortcuts", "## Help and feedback"} {
		if !strings.Contains(en, heading) {
			t.Errorf("English guide missing %q", heading)
		}
	}
	for _, heading := range []string{"## 支持的平台", "## 首次启动", "## 键盘快捷键", "## 帮助与反馈"} {
		if !strings.Contains(zh, heading) {
			t.Errorf("Chinese guide missing %q", heading)
		}
	}
	if got := strings.Count(en, "\n## "); got != strings.Count(zh, "\n## ") {
		t.Fatalf("guide section counts differ: en=%d zh=%d", got, strings.Count(zh, "\n## "))
	}
}

func TestGuideLanguageSelection(t *testing.T) {
	if got := Normalize("zh_CN.UTF-8"); got != ChineseLocale {
		t.Fatalf("Normalize(zh_CN.UTF-8) = %q", got)
	}
	if got := Normalize("en-US"); got != EnglishLocale {
		t.Fatalf("Normalize(en-US) = %q", got)
	}
	if ForLanguage("zh-CN") != Chinese() || ForLanguage("en") != English() {
		t.Fatal("language selection returned the wrong guide")
	}
	if ForLanguage("fr") != English() {
		t.Fatal("unknown language should fall back to English")
	}
	if LanguageForIndex(Index("zh")) != ChineseLocale || LanguageForIndex(Index("en")) != EnglishLocale {
		t.Fatal("index mapping is inconsistent")
	}
	if got := DetectLanguage(func(key string) string {
		if key == "LC_ALL" {
			return "zh_CN.UTF-8"
		}
		return ""
	}); got != ChineseLocale {
		t.Fatalf("DetectLanguage = %q", got)
	}
}
