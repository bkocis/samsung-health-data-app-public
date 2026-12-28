import unittest

from build_data import daily_steps, munich_timestamp


def row(day, count, updated, device="phone", source="0"):
    return {
        "day_time": day + " 00:00:00.000",
        "count": str(count),
        "step_count": str(count),
        "update_time": updated,
        "deviceuuid": device,
        "source_type": source,
    }


class DailyStepsTest(unittest.TestCase):
    def test_latest_combined_count_wins_without_adding_overlapping_rows(self):
        day = "2021-07-02"
        trends = [
            row(day, 10431, "2021-07-03", source="-2"),
            row(day, 9801, "2021-07-02", source="-2"),
            row(day, 11319, "2021-07-04", device="watch", source="18"),
        ]
        self.assertEqual(daily_steps(trends, [row(day, 9801, "2021-07-02")], trends), {day: 10431})

    def test_uses_activity_summary_then_largest_latest_device_count(self):
        a, b = "2021-07-03", "2021-07-04"
        activities = [row(a, 0, "2021-07-04"), row(a, 1234, "2021-07-03")]
        pedometer = [
            row(a, 10200, "2021-07-04"),
            row(b, 13400, "2021-07-04"),
            row(b, 7000, "2021-07-05"),
            row(b, 9200, "2021-07-05", device="watch"),
        ]
        self.assertEqual(daily_steps([], activities, pedometer), {a: 0, b: 9200})


class MunichTimestampTest(unittest.TestCase):
    def test_winter_ride_matches_export(self):
        self.assertEqual(munich_timestamp("2026-12-27 12:23:57.950"), "2026-12-27T13:23:57.950+01:00")

    def test_local_day_rolls_over_with_summer_offset(self):
        self.assertEqual(munich_timestamp("2026-07-01 22:15:00.000"), "2026-07-02T00:15:00.000+02:00")

    def test_dst_switch_uses_offset_at_the_ride_time(self):
        self.assertEqual(munich_timestamp("2026-10-25 00:30:00.000"), "2026-10-25T02:30:00.000+02:00")
        self.assertEqual(munich_timestamp("2026-10-25 01:30:00.000"), "2026-10-25T02:30:00.000+01:00")


if __name__ == "__main__":
    unittest.main()
