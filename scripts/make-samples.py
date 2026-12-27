"""Writes the two made-up sample workbooks: python scripts/make-samples.py (needs xlsxwriter). Own content, no real coach."""
import sys, os, xlsxwriter
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'web', 'public')
HEAD = ['Exercise', 'Sets', 'Reps', 'Load', 'RPE', 'Rest', 'Coach notes', 'Actual load', 'Actual reps', 'Actual RPE']
DAYS = [
  ('Day 1 - Squat', [
    ('Back Squat', 4, '5', 100, 7, '3 min', 'Brace before you unlock the knees', 5),
    ('Romanian Deadlift (Barbell)', 3, '8-10', 80, 8, '2 min', '', 2.5),
    ('Leg Press (Machine)', 3, '12', 140, 8, '2 min', 'Slow down, two seconds', 10),
    ('Plank', 3, '45s', None, None, '60 s', '', 0)]),
  ('Day 2 - Bench', [
    ('Bench Press (Barbell)', 4, '6', 70, 7, '3 min', 'Pause the last rep of each set', 2.5),
    ('Chest supported row', 4, '8-10', 32.5, 8, '2 min', '', 2.5),
    ('Shoulder Press (Dumbbell)', 3, '10', 18, 8, '90 s', '', 2),
    ('Triceps Pushdown', 3, '12-15', 25, 9, '60 s', '', 2.5)]),
  ('Day 3 - Deadlift', [
    ('Deadlift (Barbell)', 3, '5', 130, 8, '4 min', 'Reset every rep on the floor', 5),
    ('Pull Up', 3, 'AMRAP', None, 9, '2 min', 'Stop one short of failure', 0),
    ('Bulgarian Split Squat (Dumbbell)', 3, '10 each side', 16, 8, '90 s', '', 2),
    ('Hammer Curl (Dumbbell)', 3, '12', 14, 9, '60 s', '', 1)]),
]
def book(name, days, weeks, title):
  wb = xlsxwriter.Workbook(os.path.join(out, name))
  wb.set_properties({'title': title, 'comments': 'Made-up sample'})
  f = lambda **k: wb.add_format({'font_name': 'Calibri', 'font_size': 11, 'valign': 'vcenter', **k})
  top, sub = f(bold=1, font_size=16, font_color='#FFFFFF', bg_color='#1F3A34'), f(italic=1, font_color='#5A6A66')
  day, head = f(bold=1, bg_color='#CFE3DC', border=1, border_color='#9DB8AF'), f(bold=1, bg_color='#EEF4F2', border=1, border_color='#C4D3CE', text_wrap=1)
  cell, num = f(border=1, border_color='#D7E0DD'), f(border=1, border_color='#D7E0DD', align='center')
  load, mine = f(border=1, border_color='#D7E0DD', align='center', num_format='0.0'), f(border=1, border_color='#D7E0DD', align='center', bg_color='#FFFBE8')
  for w in range(1, weeks + 1):
    s = wb.add_worksheet(f'Week {w}')
    s.set_column(0, 0, 32); s.set_column(1, 5, 9); s.set_column(6, 6, 34); s.set_column(7, 9, 12); s.set_row(0, 28); s.freeze_panes(2, 1)
    s.merge_range(0, 0, 0, 9, title, top)
    s.write(1, 0, 'Fill in the yellow cells and send it back on Sunday', sub)
    r = 3
    for label, rows in days:
      s.merge_range(r, 0, r, 9, label, day); r += 1
      for c, h in enumerate(HEAD): s.write(r, c, h, head)
      r += 1
      for name_, sets, reps, kg, rpe, rest, note, step in rows:
        s.write(r, 0, name_, cell); s.write(r, 1, sets, num)
        s.write(r, 2, int(reps) if reps.isdigit() else reps, num)
        if kg is None: s.write_blank(r, 3, None, load)
        elif w == 1: s.write_number(r, 3, kg, load)
        else: s.write_formula(r, 3, f"='Week {w-1}'!D{r+1}+{step}", load, kg + step * (w - 1))
        s.write(r, 4, rpe if rpe is not None else '', num); s.write(r, 5, rest, num); s.write(r, 6, note, cell)
        for c in (7, 8, 9): s.write_blank(r, c, None, mine)
        r += 1
      r += 1
  wb.close()
book('sample-three-days.xlsx', DAYS, 4, 'Strength block (made-up sample)')
book('sample-one-day.xlsx', [('Day 1 - Quick test', [DAYS[0][1][0], DAYS[1][1][0], DAYS[2][1][1]])], 2, 'One-day sample (made up)')
# One plank hold, for checking a real workout by hand. Not part of the site.
wb = xlsxwriter.Workbook(os.path.join(out, '..', '..', 'test', 'plank-sheet.xlsx'))
wb.set_properties({'title': 'Plank check', 'comments': 'Made-up sample'})
s = wb.add_worksheet('Week 1'); s.set_column(0, 0, 24); s.set_column(4, 4, 16)
bold, mine = wb.add_format({'bold': 1}), wb.add_format({'bg_color': '#FFFBE8', 'border': 1})
s.write(0, 0, 'Day 1 - Plank', bold)
for c, h in enumerate(['Exercise', 'Sets', 'Reps', 'Rest', 'Actual']): s.write(1, c, h, bold)
for c, v in enumerate(['Plank', 1, '10s', '60 s']): s.write(2, c, v)
s.write_blank(2, 4, None, mine)
wb.close()
