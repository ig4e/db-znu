import { escapeHtml } from "./ui.js";

const SQL_KEYWORDS = new Set(
  (
    "SELECT FROM WHERE GROUP BY HAVING ORDER ASC DESC NULLS FIRST LAST FETCH NEXT ROWS ROW ONLY JOIN INNER LEFT RIGHT FULL OUTER CROSS ON AND OR NOT AS IN IS NULL " +
    "LIKE BETWEEN DISTINCT CASE WHEN THEN ELSE END EXISTS UNION ALL INTERSECT MINUS INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE SEQUENCE DROP TRUNCATE IF " +
    "CASCADE CONSTRAINTS PRIMARY FOREIGN KEY REFERENCES UNIQUE CHECK DEFAULT CONSTRAINT GENERATED ALWAYS IDENTITY START WITH INCREMENT COMMIT ROLLBACK SAVEPOINT TO " +
    "DESC DESCRIBE NUMBER VARCHAR2 CHAR DATE INTEGER SYSDATE ROWNUM DUAL NEXTVAL CURRVAL"
  ).split(" "),
);

export function highlightSql(sql) {
  return (
    sql.replace(
      /(--[^\n]*|\/\*[\s\S]*?\*\/)|('(?:[^']|'')*'?)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][A-Za-z0-9_]*)(\s*\()?|([\s\S])/g,
      (match, cmt, str, num, word, paren, other) => {
        if (cmt) return `<span class="t-cmt">${escapeHtml(cmt)}</span>`;
        if (str) return `<span class="t-str">${escapeHtml(str)}</span>`;
        if (num) return `<span class="t-num">${num}</span>`;
        if (word) {
          const keyword = word.toUpperCase();
          if (SQL_KEYWORDS.has(keyword))
            return `<span class="t-kw">${word}</span>${paren || ""}`;
          if (paren) return `<span class="t-fn">${word}</span>${paren}`;
          return word;
        }
        return escapeHtml(other);
      },
    ) + "\n"
  );
}
