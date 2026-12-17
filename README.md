# canvas undetect

website anti focus tool, that just HAPPENS to bypass canvas and well i guess edpuzzle and other stuff
* look at these people tryna capitalize on client side bullshit when i can make it for free -> https://www.canvashack.com/


# how to use
1. download this source code here (download as a zip)
2. unload it, and then make sure to store it somewhere safe (do not delete the folder, that will fuck it up)
3. change up manifest.json in any text editor and change up the name into something inconspicuous, and then the icon if you are feeling nice with it
4. unpack the extension into chrome, [how to load custom extensions into chrome](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)
5. go to the extension, and click "Turn On"
6. Reload the page and you should be good

# how does it work?
* **canvas-lms** is open source so look at their source code on how they detect for things, and just be extra careful on what they look for

* typically it detects **window unfocus events** amonst other things, so if you just cover those things you should be good

* because you are able to **block** these events it can't detect you

* however, if canvas has like service workers or something that report your activity, the entire extension becomes **bunk** because the extension can't bypass that (i think)

stay curious!

# Check out my other projects if you like what I do!
website: [https://chrisccluk.live/](https://chrisccluk.live/)

discord: https://url.chrisccluk.live/canvas-discord-github

youtube: https://www.youtube.com/@list3andtableofcontents112
