# Đặc tả Logic Engine Sudoku 9×9 — DRAKENGAME

## 2. ENGINE: YÊU CẦU LOGIC BẮT BUỘC

Engine là module thuần, tách khỏi UI, mạng và database. Bàn cờ là mảng 81 số, `0` là ô trống. Ứng viên lưu bằng bitmask 9 bit. Bộ sinh số ngẫu nhiên nhận seed để test tái lập được.

Các hàm chính (đổi tên theo quy ước của repo):

| Hàm | Nhiệm vụ |
|---|---|
| `countSolutions(grid, limit = 2)` | Đếm nghiệm bằng backtracking, dừng khi đạt `limit` |
| `solveLogically(grid, maxLevel)` | Giải chỉ bằng kỹ thuật ở mục 3, trả về từng bước |
| `gradePuzzle(grid)` | Trả về mức độ khó, hoặc `null` nếu không giải được bằng các kỹ thuật đó |
| `generatePuzzle(level, rng)` | Sinh đề đúng mức yêu cầu |
| `getHint(grid, candidates)` | Trả về bước suy luận dễ nhất tiếp theo, kèm dữ liệu để giải thích |

Mọi đề phát cho người chơi phải thỏa **tất cả**:
1. Có **đúng một nghiệm**: `countSolutions(grid, 2) === 1`.
2. Giải được hoàn toàn bằng kỹ thuật ở mục 3, **không cần đoán hay thử sai**.
3. Độ khó là **mức của kỹ thuật khó nhất buộc phải dùng**, KHÔNG dựa vào số ô trống.
4. Các ô cho sẵn đối xứng quay 180°.

**Đếm nghiệm:** luôn chọn ô có ít ứng viên nhất để thử trước. Trước khi giải phải kiểm tra đề có số trùng trong hàng, cột, khối; nếu trùng, trả về 0.

**Sinh đề:**
1. Tạo lưới đầy đủ hợp lệ bằng backtracking với thứ tự số ngẫu nhiên.
2. Duyệt các cặp ô đối xứng theo thứ tự ngẫu nhiên và thử xóa. Sau mỗi lần xóa, kiểm tra nghiệm duy nhất; nếu mất thì trả lại cặp đó.
3. Dừng khi chạm số ô cho sẵn tối thiểu: Dễ 36, các mức khác 26.
4. Gọi `gradePuzzle`. Không đúng mức thì **bỏ và sinh lại**. Tuyệt đối không gắn nhãn sai mức cho đủ số lượng.

## 3. KỸ THUẬT VÀ ĐỘ KHÓ

"Đơn vị" là một hàng, cột hoặc khối 3×3. Hai ô "thấy nhau" khi cùng nằm trong ít nhất một đơn vị.

Bộ giải luôn thử kỹ thuật theo đúng thứ tự dưới đây. **Mỗi lần có tiến triển (điền số hoặc loại ứng viên), quay lại từ kỹ thuật số 1.**

| # | Kỹ thuật | Mức | Quy tắc chính xác |
|---|---|---|---|
| 1 | Naked Single | 1 Dễ | Ô chỉ còn một ứng viên: điền số đó |
| 2 | Hidden Single | 1 Dễ | Số chỉ còn một vị trí trong một đơn vị: điền vào đó |
| 3 | Locked Candidates | 2 Trung bình | Mọi vị trí của số d trong một khối nằm trên cùng một hàng/cột: loại d khỏi phần còn lại của hàng/cột đó. Chiều ngược lại: mọi vị trí của d trong một hàng/cột nằm trong cùng một khối: loại d khỏi phần còn lại của khối |
| 4 | Naked Pair | 2 Trung bình | 2 ô trong một đơn vị có hợp ứng viên đúng 2 số: loại 2 số đó khỏi các ô khác của đơn vị |
| 5 | Hidden Pair | 2 Trung bình | 2 số chỉ xuất hiện ở đúng 2 ô của một đơn vị: loại mọi ứng viên khác khỏi 2 ô đó |
| 6 | Naked Triple | 3 Khó | Như Naked Pair với 3 ô, 3 số. Mỗi ô có thể chỉ chứa 2 trong 3 số |
| 7 | Hidden Triple | 3 Khó | Như Hidden Pair với 3 số, 3 ô |
| 8 | X-Wing | 3 Khó | Ở 2 hàng, số d chỉ nằm trong cùng 2 cột: loại d khỏi các hàng khác của 2 cột đó. Áp dụng cả khi đổi vai hàng/cột |
| 9 | XY-Wing | 3 Khó | Ô trục {x,y} thấy hai ô cánh {x,z} và {y,z}: loại z khỏi mọi ô thấy cả hai cánh |
| 10 | Swordfish | 4 Chuyên gia | Như X-Wing với 3 hàng, 3 cột. Mỗi hàng có 2 hoặc 3 vị trí |
| 11 | XYZ-Wing | 4 Chuyên gia | Ô trục {x,y,z} thấy hai ô cánh {x,z} và {y,z}: loại z khỏi mọi ô thấy cả ba ô |
| 12 | Simple Colouring | 4 Chuyên gia | Với số d, nối 2 ô nếu chúng là 2 vị trí duy nhất của d trong một đơn vị; tô 2 màu xen kẽ cho từng cụm liên thông. (a) Hai ô cùng màu thấy nhau: loại d khỏi mọi ô màu đó. (b) Ô ngoài cụm thấy cả hai màu: loại d khỏi ô đó |

Không dùng kỹ thuật dựa trên giả định nghiệm duy nhất (Unique Rectangle, BUG) và không dùng thử sai.

## 4. TEST BẮT BUỘC CHO ENGINE

Các đề mẫu dưới đây đã được kiểm chứng bằng một engine độc lập.

**Đúng một nghiệm, đúng mức:**

```text
Mức 1
đề:   806009000700000000049102000050400070090000020020003080000507140000000009000800307
giải: 836759214712346598549182736651428973398675421427913685983567142175234869264891357

Mức 2
đề:   630009000004580090009200000000032040403000102050810000000006500020078400000400021
giải: 635749218214583697879261354186932745493657182752814936948126573521378469367495821

Mức 3 (cần XY-Wing)
đề:   000090002070005008030028040001080020800000009040060300060240050100800090400010000
giải: 518794632274635918936128547691583724853472169742961385369247851127856493485319276

Mức 3 (cần X-Wing)
đề:   000500600000100084000028030002000847500000003389000500040850000650007000008009000
giải: 817543629235196784496728135162935847574281963389674512941852376653417298728369451

Mức 4 (cần Simple Colouring)
đề:   000100006180002030600090080000800700018205640005006000040050002020300019700008000
giải: 397184256184562937652793481463819725918275643275436198849651372526347819731928564
```

**Phải bị từ chối:**

```text
Nhiều hơn một nghiệm:
004208901000500002020000800010083000040000090000160080003000070700009000201307409

Một nghiệm nhưng không giải được bằng 12 kỹ thuật thì gradePuzzle trả về null.
Đề có hai số trùng trong một hàng/cột/khối thì countSolutions trả về 0.
```

**Kiểm tra hàng loạt:** sinh 200 đề mỗi mức với seed cố định. 100% phải thỏa:
- Đúng một nghiệm; nghiệm hợp lệ và giữ nguyên các ô cho sẵn.
- `gradePuzzle` trả về đúng mức yêu cầu.
- Với mức L > 1, `solveLogically(grid, L - 1)` **không** giải được.
- **Tính đúng đắn:** ở mọi bước, không kỹ thuật nào điền số sai hoặc loại mất chữ số đúng của ô. Đây là test quan trọng nhất.
- Các ô cho sẵn đối xứng 180°.

Mỗi kỹ thuật cũng cần ít nhất một unit test riêng, kiểm tra đúng những ứng viên nào bị loại.

**Số tham chiếu** từ engine mẫu, khi xóa ô tới sàn 26: khoảng 68% ra mức 1, 9% mức 2, 4% mức 3, 5% mức 4, 14% không giải được bằng 12 kỹ thuật. Tốc độ khoảng 1 ms mỗi lần thử. Nếu lệch rất xa, nhiều khả năng một kỹ thuật bị cài sai; hãy kiểm tra lại.
