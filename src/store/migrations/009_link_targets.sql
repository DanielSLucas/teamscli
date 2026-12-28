-- Stored text lost link targets (Teams `<a href>` with a shortened label), emoji and GIFs (`<img>`); let "history fetch" walk each conversation again to refresh it.
UPDATE checkpoints SET history_complete = 0 WHERE scope != 'conversations';
