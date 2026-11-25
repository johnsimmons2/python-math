"""numlab: interactive explorer for numbers, sequences and other mathematical objects."""

import sys

# Arbitrary-size integers are first-class here: lift CPython's int<->str digit limit.
sys.set_int_max_str_digits(0)

__version__ = "0.1.0"
