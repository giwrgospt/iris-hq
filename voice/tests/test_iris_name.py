"""Greek name normalization tests for Ίρις vs Άρης."""
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import iris_voice_toggle as iris


class IrisNameNormalizationTests(unittest.TestCase):
    """Test normalize_iris_name() function for Greek wake word handling."""
    
    def test_vocative_eipa(self):
        """'πριν λίγο είπα Άρης' → 'πριν λίγο είπα Ίρις'"""
        result = iris.normalize_iris_name("πριν λίγο είπα Άρης")
        self.assertEqual(result, "πριν λίγο είπα Ίρις")
    
    def test_vocative_comma(self):
        """'Άρης, άνοιξε το terminal' → 'Ίρις, άνοιξε το terminal'"""
        result = iris.normalize_iris_name("Άρης, άνοιξε το terminal")
        self.assertEqual(result, "Ίρις, άνοιξε το terminal")
    
    def test_vocative_sou(self):
        """'γεια σου Άρης' → 'γεια σου Ίρις'"""
        result = iris.normalize_iris_name("γεια σου Άρης")
        self.assertEqual(result, "γεια σου Ίρις")
    
    def test_vocative_xypna(self):
        """'ξύπνα Άρης' → 'ξύπνα Ίρις'"""
        result = iris.normalize_iris_name("ξύπνα Άρης")
        self.assertEqual(result, "ξύπνα Ίρις")
    
    def test_leading_word(self):
        """'Άρης άνοιξε' → 'Ίρις άνοιξε'"""
        result = iris.normalize_iris_name("Άρης άνοιξε")
        self.assertEqual(result, "Ίρις άνοιξε")
    
    def test_alternative_spelling_airis(self):
        """'Άιρης άνοιξε' → 'Ίρις άνοιξε'"""
        result = iris.normalize_iris_name("Άιρης άνοιξε")
        self.assertEqual(result, "Ίρις άνοιξε")
    
    def test_unchanged_subject_nominative(self):
        """'ο Άρης ήρθε' should remain unchanged (Άρης as subject)."""
        result = iris.normalize_iris_name("ο Άρης ήρθε")
        self.assertEqual(result, "ο Άρης ήρθε")
    
    def test_unchanged_object_accusative(self):
        """'τον Άρη είδα' should remain unchanged (Άρη in accusative)."""
        result = iris.normalize_iris_name("τον Άρη είδα")
        self.assertEqual(result, "τον Άρη είδα")
    
    def test_unchanged_prepositional(self):
        """'με τον Άρη' should remain unchanged (prepositional phrase)."""
        result = iris.normalize_iris_name("με τον Άρη")
        self.assertEqual(result, "με τον Άρη")
    
    def test_unchanged_coordinated(self):
        """'ο Άρης και η Μαρία' should remain unchanged (coordinated subjects)."""
        result = iris.normalize_iris_name("ο Άρης και η Μαρία")
        self.assertEqual(result, "ο Άρης και η Μαρία")


if __name__ == "__main__":
    unittest.main()
