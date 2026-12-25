package cc.minedsa.halochat.support;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

class TextRulesTest {

    @Test
    void normalizesLineEndingsAndTrimsButKeepsInnerNewlines() {
        var value = TextRules.required("  第一行\r\n第二行\t  ", 100, "empty", "too long");
        assertThat(value).isEqualTo("第一行\n第二行");
    }

    @Test
    void rejectsBlankAndControlCharacters() {
        assertThatThrownBy(() -> TextRules.required("  \n ", 20, "empty", "too long"))
            .isInstanceOf(ChatException.class).hasMessage("empty");
        assertThatThrownBy(() -> TextRules.required("abc\u0000def", 20, "empty", "too long"))
            .isInstanceOf(ChatException.class).hasMessageContaining("非法控制字符");
    }

    @Test
    void countsUnicodeCodePointsNotUtf16Units() {
        String fourEmoji = "😀😀😀😀";
        assertThat(TextRules.required(fourEmoji, 4, "empty", "too long")).isEqualTo(fourEmoji);
        assertThatThrownBy(() -> TextRules.required(fourEmoji, 3, "empty", "too long"))
            .isInstanceOf(ChatException.class).hasMessage("too long");
    }

    @Test
    void optionalBlankBecomesNull() {
        assertThat(TextRules.optional(" \r\n ", 10, "too long")).isNull();
        assertThat(TextRules.optional(null, 10, "too long")).isNull();
        assertThat(TextRules.optional(" 公告 ", 10, "too long")).isEqualTo("公告");
    }
}
