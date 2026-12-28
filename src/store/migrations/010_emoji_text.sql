-- Stored text lost emoji and GIFs (Teams `<img>`); let "history fetch" walk each conversation again to refresh it.
UPDATE checkpoints SET history_complete = 0 WHERE scope != 'conversations';
