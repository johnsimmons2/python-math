"""Wiki pages for the matrix lab's operators (the lab computes in the browser; its docs live here
with the property docs so they are searchable, editable and shown on hover the same way).

Keys match the operator keys in frontend/src/matrix/ops.ts, plus ``equation`` for equation nodes.
Text fields are plain text; formulas use Unicode and index notation (Einstein summation is never
implied: every sum is written out)."""

W = "https://en.wikipedia.org/wiki/"

# fields a user may edit; links are edited as lines of "Title | URL"
OP_DOC_FIELDS = ("summary", "definition", "shape", "example", "notes", "links")


def _links(*pairs: str) -> list[list[str]]:
    return [[p.replace("_", " ").replace("%27", "'"), W + p] for p in pairs]


OP_DOCS: dict[str, dict] = {
    "add": {
        "label": "Add", "symbol": "+", "group": "Combine two",
        "summary": "Entrywise sum A + B of two tensors with the same shape.",
        "definition": "(A + B)ᵢⱼ… = Aᵢⱼ… + Bᵢⱼ…\n\nAddition is commutative and associative, the zero tensor is its identity, and −A is the inverse of A. A scalar added to a tensor is added to every entry (broadcasting); this is a convenience of the lab, not the usual matrix convention, under which A + c means A + c·I.",
        "shape": "Both inputs must have exactly the same shape, which is also the result's shape. A scalar on either side is allowed and keeps the other side's shape.",
        "example": "[[1, 2], [3, 4]] + [[0, 1], [1, 0]] = [[1, 3], [4, 4]]",
        "notes": "",
        "links": _links("Matrix_addition"),
        "related": ["sub", "hadamard", "neg"],
    },
    "sub": {
        "label": "Subtract", "symbol": "−", "group": "Combine two",
        "summary": "Entrywise difference A − B of two tensors with the same shape.",
        "definition": "(A − B)ᵢⱼ… = Aᵢⱼ… − Bᵢⱼ…  — the same as A + (−B).\n\nNot commutative: A − B = −(B − A).",
        "shape": "Both inputs must have exactly the same shape; a scalar on either side is subtracted from (or has subtracted from it) every entry.",
        "example": "[[5, 5], [5, 5]] − [[1, 2], [3, 4]] = [[4, 3], [2, 1]]",
        "notes": "",
        "links": _links("Matrix_addition", "Additive_inverse"),
        "related": ["add", "neg"],
    },
    "mul": {
        "label": "Multiply", "symbol": "·", "group": "Combine two",
        "summary": "Matrix product, generalised: scales by a scalar, otherwise sums A's last axis against B's first.",
        "definition": "Scalar times tensor: (cA)ᵢⱼ… = c·Aᵢⱼ….\n\nOtherwise, for A of shape (a₁, …, aₚ, k) and B of shape (k, b₁, …, b_q):\n  (A·B)[i₁…iₚ, j₁…j_q] = Σₜ A[i₁…iₚ, t] · B[t, j₁…j_q]\n\nFor matrices this is the usual row-by-column product (AB)ᵢⱼ = Σₜ Aᵢₜ Bₜⱼ; for a matrix and a vector it is the matrix acting on the vector; for two vectors it is the dot product (without complex conjugation). Associative and distributive over addition, but not commutative: AB and BA usually differ, and one of them may not even exist.",
        "shape": "Inner dimensions must agree: the last size of A equals the first size of B. (m×k)·(k×n) → m×n; (m×k)·k → m; k·k → scalar; (2×3×4)·(4×5) → 2×3×5. A scalar on either side always works and keeps the other side's shape.",
        "example": "[[1, 2], [3, 4]] · [[0, 1], [1, 0]] = [[2, 1], [4, 3]]\n[[1, 2], [3, 4]] · [1, 1] = [3, 7]\n2×3 · 2×3 is refused: inner dimensions 3 ≠ 2.",
        "notes": "This is numpy's tensordot(A, B, axes=1). For the conjugate-linear inner product of complex vectors use u† · v.",
        "links": _links("Matrix_multiplication", "Scalar_multiplication", "Dot_product", "Tensor_contraction"),
        "related": ["hadamard", "kron", "outer", "contract", "power"],
    },
    "hadamard": {
        "label": "Entrywise product", "symbol": "∘", "group": "Combine two",
        "summary": "Hadamard (Schur) product: multiply matching entries.",
        "definition": "(A ∘ B)ᵢⱼ… = Aᵢⱼ… · Bᵢⱼ…\n\nCommutative and associative; the all-ones tensor is its identity. Unlike the matrix product it ignores the linear-map meaning of a matrix and treats it as an array of numbers.",
        "shape": "Both inputs must have the same shape (or one is a scalar); the result has that shape.",
        "example": "[[1, 2], [3, 4]] ∘ [[0, 1], [1, 0]] = [[0, 2], [3, 0]]",
        "notes": "In equations: A .* B, A ∘ B or had(A, B). The Schur product theorem says the Hadamard product of two positive semidefinite matrices is positive semidefinite.",
        "links": _links("Hadamard_product_(matrices)"),
        "related": ["mul", "add"],
    },
    "kron": {
        "label": "Kronecker product", "symbol": "⊗", "group": "Combine two",
        "summary": "Block matrix with a copy of B scaled by each entry of A.",
        "definition": "For an m×n matrix A and a p×q matrix B, A ⊗ B is the mp×nq block matrix\n  [[a₁₁B, …, a₁ₙB], …, [aₘ₁B, …, aₘₙB]],\ni.e. (A ⊗ B)[p·i + r, q·j + s] = Aᵢⱼ · Bᵣₛ (indices from 0). The same rule applies axis by axis to tensors of any equal rank.\n\nKey identities: (A ⊗ B)(C ⊗ D) = AC ⊗ BD when the products exist; (A ⊗ B)ᵀ = Aᵀ ⊗ Bᵀ; (A ⊗ B)⁻¹ = A⁻¹ ⊗ B⁻¹; det(A ⊗ B) = det(A)ᵖ·det(B)ᵐ for square A (m×m) and B (p×p); tr(A ⊗ B) = tr(A)·tr(B). Not commutative, but A ⊗ B and B ⊗ A are permutation-similar.",
        "shape": "Both inputs need the same rank; sizes multiply axis by axis: (m×n) ⊗ (p×q) → mp×nq. A matrix and a vector are refused (use the tensor product, which joins shapes instead).",
        "example": "[[1, 2], [3, 4]] ⊗ [[0, 1], [1, 0]] = [[0, 1, 0, 2], [1, 0, 2, 0], [0, 3, 0, 4], [3, 0, 4, 0]]",
        "notes": "The Kronecker product is the matrix of the tensor product of linear maps in the standard basis. It is how quantum states and operators of composite systems are built: two spin-½ operators σ ⊗ σ act on the 4-dimensional two-particle space.",
        "links": _links("Kronecker_product", "Tensor_product"),
        "related": ["outer", "dsum", "mul"],
    },
    "outer": {
        "label": "Tensor product", "symbol": "⊗ₜ", "group": "Combine two",
        "summary": "Outer product: every entry of A times every entry of B, with the shapes joined.",
        "definition": "(A ⊗ B)[i₁…iₚ, j₁…j_q] = A[i₁…iₚ] · B[j₁…j_q]\n\nThe rank of the result is the sum of the ranks. For two vectors u, v this is the matrix uvᵀ, which has rank 1 (unless one is zero).",
        "shape": "Always allowed: shape (a₁…aₚ) with (b₁…b_q) gives (a₁…aₚ, b₁…b_q). 2×3 with 4 → 2×3×4.",
        "example": "[1, 2] ⊗ [3, 4, 5] = [[3, 4, 5], [6, 8, 10]]",
        "notes": "Contracting axes of an outer product gives back products and traces: contract(outer(A, B), 1, 2) = A·B for matrices. The Kronecker product is the outer product with axes interleaved and merged.",
        "links": _links("Outer_product", "Tensor_product", "Tensor"),
        "related": ["kron", "contract", "mul"],
    },
    "dsum": {
        "label": "Direct sum", "symbol": "⊕", "group": "Combine two",
        "summary": "Block-diagonal matrix with A top-left and B bottom-right.",
        "definition": "A ⊕ B = [[A, 0], [0, B]]\n\nIt represents A and B acting independently on the two parts of a direct sum of spaces. det(A ⊕ B) = det A · det B, tr(A ⊕ B) = tr A + tr B, rank(A ⊕ B) = rank A + rank B, and (A ⊕ B)(C ⊕ D) = AC ⊕ BD.",
        "shape": "Both inputs must be matrices (rank 2); m×n ⊕ p×q → (m+p)×(n+q).",
        "example": "[[1]] ⊕ [[2, 3], [4, 5]] = [[1, 0, 0], [0, 2, 3], [0, 4, 5]]",
        "notes": "",
        "links": _links("Direct_sum", "Block_matrix"),
        "related": ["kron"],
    },
    "comm": {
        "label": "Commutator", "symbol": "[,]", "group": "Combine two",
        "summary": "[A, B] = AB − BA: how far A and B are from commuting.",
        "definition": "[A, B] = AB − BA\n\nZero exactly when A and B commute. It is antisymmetric ([A, B] = −[B, A]), bilinear, satisfies the Jacobi identity [A, [B, C]] + [B, [C, A]] + [C, [A, B]] = 0, and tr[A, B] = 0 always. With it, square matrices form a Lie algebra.",
        "shape": "Both AB and BA must exist and have the same shape — in practice two square matrices of the same size (or a scalar with anything, giving zero).",
        "example": "For the Pauli matrices: [σx, σy] = 2i·σz, [σy, σz] = 2i·σx, [σz, σx] = 2i·σy.",
        "notes": "In quantum mechanics, observables that do not commute cannot be measured simultaneously with arbitrary precision; [x, p] = iħ is the canonical example.",
        "links": _links("Commutator", "Lie_algebra", "Pauli_matrices"),
        "related": ["acomm", "mul"],
    },
    "acomm": {
        "label": "Anticommutator", "symbol": "{,}", "group": "Combine two",
        "summary": "{A, B} = AB + BA.",
        "definition": "{A, B} = AB + BA\n\nSymmetric and bilinear. ½{A, B} is the Jordan product, which turns the Hermitian matrices into a Jordan algebra.",
        "shape": "Both AB and BA must exist and have the same shape (two square matrices of the same size).",
        "example": "Pauli matrices anticommute pairwise: {σᵢ, σⱼ} = 2δᵢⱼ·I. Dirac gamma matrices satisfy {γᵘ, γᵛ} = 2ηᵘᵛ·I, which defines a Clifford algebra — the algebra spinors live in.",
        "notes": "",
        "links": _links("Commutator", "Clifford_algebra", "Gamma_matrices", "Jordan_algebra"),
        "related": ["comm", "mul"],
    },
    "neg": {
        "label": "Negate", "symbol": "−x", "group": "Transform",
        "summary": "−A: every entry negated.",
        "definition": "(−A)ᵢⱼ… = −Aᵢⱼ…, the additive inverse: A + (−A) = 0.",
        "shape": "Any shape; unchanged.",
        "example": "−[[1, −2], [0, 3]] = [[−1, 2], [0, −3]]",
        "notes": "",
        "links": _links("Additive_inverse"),
        "related": ["sub"],
    },
    "transpose": {
        "label": "Transpose", "symbol": "ᵀ", "group": "Transform",
        "summary": "Rows become columns; for tensors the axis order is reversed.",
        "definition": "(Aᵀ)ᵢⱼ = Aⱼᵢ. For a rank-r tensor the lab reverses all axes: (Aᵀ)[i₁…iᵣ] = A[iᵣ…i₁].\n\n(Aᵀ)ᵀ = A, (AB)ᵀ = BᵀAᵀ, (A + B)ᵀ = Aᵀ + Bᵀ, det Aᵀ = det A, rank Aᵀ = rank A. A matrix with Aᵀ = A is symmetric; with Aᵀ = −A, skew-symmetric.",
        "shape": "Shape reversed: m×n → n×m, (a, b, c) → (c, b, a). A vector is unchanged (the lab does not distinguish row and column vectors).",
        "example": "[[1, 2, 3], [4, 5, 6]]ᵀ = [[1, 4], [2, 5], [3, 6]]",
        "notes": "For complex matrices the conjugate transpose (†) is usually the meaningful one. To swap only some axes of a tensor, use Permute axes. In equations: A^T, A' or T(A).",
        "links": _links("Transpose", "Symmetric_matrix"),
        "related": ["dagger", "permute", "conj"],
    },
    "dagger": {
        "label": "Conjugate transpose", "symbol": "†", "group": "Transform",
        "summary": "Hermitian adjoint A† = conj(A)ᵀ.",
        "definition": "(A†)ᵢⱼ = conj(Aⱼᵢ)\n\n(AB)† = B†A†, (A†)† = A, and ⟨Ax, y⟩ = ⟨x, A†y⟩ for the standard inner product. A = A† means Hermitian (real eigenvalues; observables in quantum mechanics); A†A = I means unitary; AA† = A†A means normal. For real matrices it equals the transpose.",
        "shape": "Shape reversed, as for the transpose.",
        "example": "[[1, i], [2, 3−i]]† = [[1, 2], [−i, 3+i]]\nEvery Pauli matrix is Hermitian: σ† = σ.",
        "notes": "In equations: A^H, A† or dag(A). The inner product of complex vectors is u† · v.",
        "links": _links("Conjugate_transpose", "Hermitian_matrix", "Unitary_matrix", "Normal_matrix"),
        "related": ["transpose", "conj"],
    },
    "conj": {
        "label": "Conjugate", "symbol": "z̄", "group": "Transform",
        "summary": "Complex conjugate of every entry (a + bi → a − bi).",
        "definition": "(Ā)ᵢⱼ… = conj(Aᵢⱼ…). Real entries are unchanged. conj(AB) = conj(A)·conj(B).",
        "shape": "Any shape; unchanged.",
        "example": "conj([1+2i, −i, 3]) = [1−2i, i, 3]",
        "notes": "",
        "links": _links("Complex_conjugate"),
        "related": ["dagger", "transpose"],
    },
    "inverse": {
        "label": "Inverse", "symbol": "⁻¹", "group": "Transform",
        "summary": "A⁻¹, the matrix with A·A⁻¹ = A⁻¹·A = I; exact.",
        "definition": "A square matrix A is invertible exactly when det A ≠ 0 (equivalently, rank A = n). Then A⁻¹ = adj(A) / det(A), where adj is the adjugate.\n\n(AB)⁻¹ = B⁻¹A⁻¹, (Aᵀ)⁻¹ = (A⁻¹)ᵀ, det(A⁻¹) = 1/det A.\n\nThe lab computes it by Gauss–Jordan elimination of [A | I] over exact complex rationals, so the result has no rounding error.",
        "shape": "Square matrix n×n → n×n. Anything else is refused; a singular matrix (determinant 0) is accepted as a wire but shows an error.",
        "example": "[[2, 1], [1, 1]]⁻¹ = [[1, −1], [−1, 2]]\n[[1, 2], [2, 4]] has determinant 0 and no inverse.",
        "notes": "Solving A·x = b is better written inv(A)*b in an equation; for large systems elimination without forming the inverse is cheaper, but here everything is exact either way.",
        "links": _links("Invertible_matrix", "Gaussian_elimination", "Adjugate_matrix", "Singular_matrix"),
        "related": ["det", "rref", "rank", "power"],
    },
    "power": {
        "label": "Power", "symbol": "xᵏ", "group": "Transform",
        "summary": "Aᵏ: A multiplied by itself k times (A⁰ = I, negative k uses the inverse).",
        "definition": "Aᵏ = A·A·…·A (k factors), A⁰ = I, A⁻ᵏ = (A⁻¹)ᵏ.\n\nComputed by repeated squaring, so Aᵏ needs about 2·log₂k products. Aᵐ·Aⁿ = Aᵐ⁺ⁿ, but (AB)ᵏ ≠ AᵏBᵏ unless A and B commute.",
        "shape": "Square matrix (or a scalar); the shape is unchanged. k must be a whole number with |k| ≤ 4096; negative k needs an invertible matrix.",
        "example": "[[1, 1], [1, 0]]¹⁰ = [[89, 55], [55, 34]] — Fibonacci numbers F₁₁, F₁₀, F₉.",
        "notes": "In equations: A^3, A^-1, A^(−2).",
        "links": _links("Matrix_multiplication", "Exponentiation_by_squaring"),
        "related": ["mul", "inverse"],
    },
    "rref": {
        "label": "Row reduce", "symbol": "rref", "group": "Transform",
        "summary": "Reduced row echelon form by Gauss–Jordan elimination.",
        "definition": "Row operations (swap rows, scale a row by a nonzero number, add a multiple of one row to another) are applied until each nonzero row starts with a leading 1 (pivot), each pivot is to the right of the one above, pivots are the only nonzero entries in their columns, and zero rows are at the bottom. The result is unique for a given matrix.\n\nThe number of pivots is the rank; the pivot columns of A form a basis of its column space; the nonzero rows of rref(A) form a basis of its row space.",
        "shape": "Matrix m×n → m×n.",
        "example": "rref([[1, 2, 3], [2, 4, 7]]) = [[1, 2, 0], [0, 0, 1]]",
        "notes": "Row-reducing [A | b] solves A·x = b; row-reducing [A | I] gives [I | A⁻¹] when A is invertible.",
        "links": _links("Row_echelon_form", "Gaussian_elimination"),
        "related": ["rank", "inverse", "det"],
    },
    "permute": {
        "label": "Permute axes", "symbol": "σ", "group": "Transform",
        "summary": "Reorder the axes of a tensor (a general transpose).",
        "definition": "With axes = (σ₀, …, σᵣ₋₁), the result is B[i₀…iᵣ₋₁] where axis k of B is axis σₖ of A: B has shape (n_σ₀, …, n_σᵣ₋₁) and B[j] = A[i] with i_σₖ = jₖ.\n\naxes 1 0 is the matrix transpose; reversing all axes is the lab's Transpose.",
        "shape": "axes must be a permutation of 0…r−1 for a rank-r input; sizes are permuted with it: (2, 3, 4) with axes 2 0 1 → (4, 2, 3).",
        "example": "permute(A, 1, 0) = Aᵀ for a matrix A.",
        "notes": "Index-gymnastics such as raising, lowering and reordering tensor indices in physics are axis permutations combined with products.",
        "links": _links("Tensor", "Permutation", "Transpose"),
        "related": ["transpose", "reshape", "contract"],
    },
    "reshape": {
        "label": "Reshape", "symbol": "⤨", "group": "Transform",
        "summary": "Same entries in row-major order, new shape.",
        "definition": "The entries are read in row-major order (last index fastest) and written into the new shape in the same order. Nothing is computed; only the indexing changes.",
        "shape": "The new shape must have the same number of entries: 2×3 (6) can become 6, 3×2, 1×6, 2×3×1 …; 2×3 → 4×2 is refused.",
        "example": "reshape([[1, 2, 3], [4, 5, 6]], 3, 2) = [[1, 2], [3, 4], [5, 6]]",
        "notes": "Reshaping to a single axis is vectorisation (in row-major order; mathematics often uses column-major vec, which stacks columns instead).",
        "links": _links("Row-_and_column-major_order", "Vectorization_(mathematics)"),
        "related": ["permute"],
    },
    "det": {
        "label": "Determinant", "symbol": "det", "group": "Reduce",
        "summary": "det A: the signed volume scale factor of a square matrix.",
        "definition": "det A = Σ over permutations σ of sign(σ) · Πᵢ A[i, σ(i)].\n\nIt is nonzero exactly when A is invertible. det(AB) = det A · det B, det Aᵀ = det A, det(cA) = cⁿ det A for n×n A, swapping two rows flips the sign, and the determinant of a triangular matrix is the product of its diagonal.\n\nThe lab computes it by exact elimination (the product of the pivots, with a sign for each row swap), not by the permutation sum.",
        "shape": "Square matrix n×n → scalar. Anything else is refused.",
        "example": "det [[1, 2], [3, 4]] = 1·4 − 2·3 = −2\ndet σy = −1 for the Pauli matrix σy.",
        "notes": "",
        "links": _links("Determinant", "Gaussian_elimination", "Cramer%27s_rule"),
        "related": ["inverse", "trace", "rank"],
    },
    "trace": {
        "label": "Trace", "symbol": "tr", "group": "Reduce",
        "summary": "tr A: sum of the diagonal entries of a square matrix.",
        "definition": "tr A = Σᵢ Aᵢᵢ\n\nLinear; tr(AB) = tr(BA) (so the trace is unchanged by a change of basis, tr(P⁻¹AP) = tr A); tr Aᵀ = tr A; it equals the sum of the eigenvalues counted with multiplicity.",
        "shape": "Square matrix n×n → scalar. For other tensors use Contract axes.",
        "example": "tr [[1, 2], [3, 4]] = 5; every commutator has trace 0.",
        "notes": "",
        "links": _links("Trace_(linear_algebra)"),
        "related": ["contract", "det"],
    },
    "rank": {
        "label": "Rank", "symbol": "rk", "group": "Reduce",
        "summary": "Number of linearly independent rows (equivalently columns).",
        "definition": "rank A = dimension of the column space = dimension of the row space = number of pivots in rref(A).\n\nrank A ≤ min(m, n); an n×n matrix is invertible exactly when rank A = n; rank(AB) ≤ min(rank A, rank B); rank-nullity: rank A + dim null(A) = n (number of columns).",
        "shape": "Matrix m×n → scalar.",
        "example": "rank [[1, 2], [2, 4]] = 1 (the rows are multiples of each other).",
        "notes": "Not to be confused with the rank (order, number of axes) of a tensor, which the lab shows as \"rank r\" in the shape editor.",
        "links": _links("Rank_(linear_algebra)", "Row_echelon_form"),
        "related": ["rref", "det"],
    },
    "contract": {
        "label": "Contract axes", "symbol": "Σᵢᵢ", "group": "Reduce",
        "summary": "Sum over a pair of equal-length axes, removing both (the trace for any rank).",
        "definition": "Contracting axes i and j of T sets the two indices equal and sums:\n  C[rest] = Σₜ T[…, t (axis i), …, t (axis j), …]\n\nFor a matrix, contracting axes 0 and 1 is the trace. Combined with the outer product it gives every product: contract(outer(A, B), 1, 2) = A·B for matrices, and contract(outer(u, v), 0, 1) = u·v for vectors. In index notation this is a repeated index: Tᵃᵇᵃ → Σₐ Tᵃᵇᵃ.",
        "shape": "Axes i ≠ j must exist and have the same length; the result drops both: (3, 4, 3) contracting 0 and 2 → (4).",
        "example": "εᵢⱼₖ εᵢⱼₖ = 6 for the Levi-Civita symbol: contract(contract(contract(outer(E, E), 0, 3), 0, 2), 0, 1).",
        "notes": "",
        "links": _links("Tensor_contraction", "Einstein_notation", "Levi-Civita_symbol"),
        "related": ["trace", "outer", "mul", "permute"],
    },
    "equation": {
        "label": "Equation", "symbol": "=", "group": "Objects",
        "summary": "An expression over other objects' labels, evaluated exactly, e.g. 2A·B − C^T.",
        "definition": "Operators: + − (entrywise), * · @ (Multiply, also implicit: 2A, 2(A+B)), / (by a scalar), .* or ∘ (entrywise product), ⊗ (Kronecker), ⊕ (direct sum), ^k (power, ^-1 inverse), ^T or ' (transpose), ^H or † (conjugate transpose). i is the imaginary unit. Literal tensors are written as nested lists: [[1, 2], [3, 4]].\n\nFunctions: det, tr, inv, T, dag, conj, rank, rref, kron, outer, had, dsum, comm, acomm, contract(A, i, j), reshape(A, n, …), permute(A, i, …), I(n), zeros(n, …), ones(n, …).",
        "shape": "Every operation applies its own shape rule; the first one that fails is reported with the part of the equation it came from, e.g. \"cannot multiply 2×3 by 2×3: inner dimensions 3 ≠ 2 — in “B*A”\".",
        "example": "X*Y − i*Z (zero for the Pauli matrices)\ninv(A)*b (solves A·x = b)\nkron(X, Y) + I(4)",
        "notes": "Labels are case-sensitive; AB is one label, not A times B — write A*B or A B.",
        "links": _links("Matrix_(mathematics)", "Pauli_matrices", "Spinor"),
        "related": ["mul", "kron", "inverse"],
    },
}


def links_text(links: list[list[str]]) -> str:
    return "\n".join(f"{t} | {u}" for t, u in links)


def parse_links(text: str) -> list[list[str]]:
    out = []
    for line in text.splitlines():
        if not line.strip():
            continue
        title, sep, url = line.rpartition("|")
        if not sep:
            title, url = line.strip(), line.strip()
        title, url = title.strip(), url.strip()
        if not url.startswith(("https://", "http://")):
            raise ValueError(f"link “{line.strip()}” needs a URL starting with https://")
        out.append([title or url, url])
    return out
