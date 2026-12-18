"""cloudscraper 兼容层：直接返回内置 requests.Session。"""
from requests import Session


class CloudScraper(Session):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)


def create_scraper(*args, **kwargs):
    return CloudScraper()


def get_tokens(*args, **kwargs):
    return {}


def is_Challenge_Request(*args, **kwargs):
    return False
